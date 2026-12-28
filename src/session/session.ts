import { createStore } from 'zustand/vanilla'
import { interval, Timeline, type Cue } from '../subtitles/timeline'
import { createPlayback } from '../playback/controller'
import type { PlatformAdapter, PlayerTarget } from '../platforms/adapter'
import type { Settings } from '../library/settings'
import type { SavedPhrase } from '../library/phrases'
import { requestPhrases } from '../library/requests'
import { storageFailure } from '../library/storage-error'
import { observeLocalChanges } from '../library/local-changes'
import { createLineBuffer, lookupId, requestLookup } from '../translation/lookup'
import type { Input } from '../translation/model'
import { createNotifications, type Notice } from './notifications'

// Native players can draw the next cue early or clear the last one late.
// Guard only their layer, keeping Luma playback and cue times exact.
const captionMarginMs = 250

type View = {
  preview: boolean
  active: readonly Cue[]
  hideNativeCaptions: boolean
  panelCue: Cue | undefined
  canPrevious: boolean
  canNext: boolean
  rows: readonly Cue[]
  complete: boolean
  language: string
  speaking: string | null
  notices: Notice[]
  phrases: SavedPhrase[]
  wordMarksRevision: number
  savingPhrases: ReadonlySet<string> | null
  settings: Settings
}

// Keep native objects for active-line identity. VTT can repeat the last cue of
// the previous part, and the player later supplies the same intervals itself.
function transcript(native: readonly Cue[], extra: readonly Cue[]) {
  if (!extra.length) return native
  const seen = new Set(native.map(interval))
  const missing = extra.filter((cue) => !seen.has(interval(cue)))
  return missing.length ? [...native, ...missing].sort((a, b) => a.startMs - b.startMs) : native
}

export function createSession(adapter: PlatformAdapter, target: PlayerTarget, settings: Settings) {
  const { video } = target
  const timeline = new Timeline()
  const extra = new Timeline()
  const store = createStore<View>(() => ({
    preview: false,
    active: [],
    hideNativeCaptions: false,
    panelCue: undefined,
    canPrevious: false,
    canNext: false,
    rows: [],
    complete: false,
    language: '',
    speaking: null,
    notices: [],
    phrases: [],
    wordMarksRevision: 0,
    savingPhrases: null,
    settings,
  }))
  const listeners = new AbortController()
  let trackId: string | null = null
  let pinned: Cue | null = null
  let hovered: Cue | null = null
  let frame = 0
  let ended = false
  const notifications = createNotifications(settings, (notices) => store.setState({ notices }))
  let subtitleError = false

  async function lookup(input: Input, more = false) {
    const key = lookupId(input, settings, more)
    const result = await requestLookup(input, more)
    if (!ended && key === lookupId(input, settings, more)) notifications.translation(input.kind, result)
    return result
  }

  function saveFailed(error: unknown) {
    notifications.show(storageFailure(error) === 'space' ? 'space' : 'saveFailed')
  }

  // Each response contains the entire list. Apply reads and writes in order
  // while disabling only the intervals that have a pending toggle.
  let phraseQueue = Promise.resolve()
  function loadPhrases(cue?: Cue) {
    const { savingPhrases, language } = store.getState()
    const key = cue && interval(cue)
    if (ended || (key && (!savingPhrases || savingPhrases.has(key)))) return Promise.resolve()
    if (key) store.setState({ savingPhrases: new Set(savingPhrases).add(key) })
    const { videoId } = target
    phraseQueue = phraseQueue.then(async () => {
      if (ended && !cue) return
      try {
        const phrases = await requestPhrases(cue
          ? { type: 'phrases:toggle', videoId, language, cue }
          : { type: 'phrases:list', videoId })
        if (!ended) store.setState({ phrases })
      } catch (error) {
        if (ended) return
        if (cue) saveFailed(error)
        else notifications.show('unavailable')
      } finally {
        if (!ended && (key || !store.getState().savingPhrases)) {
          const pending = new Set(store.getState().savingPhrases)
          if (key) pending.delete(key)
          store.setState({ savingPhrases: pending })
        }
      }
    })
    return phraseQueue
  }
  void loadPhrases()
  const unsubscribeLibrary = observeLocalChanges((changes) => {
    if (changes.phrasesRevision) void loadPhrases()
    if (changes.wordMarksRevision) {
      store.setState((state) => ({ wordMarksRevision: state.wordMarksRevision + 1 }))
    }
  })

  function controller() {
    const instance = createPlayback(
      video,
      (cue) => {
        if (ended) return
        pinned = cue
        renderTime()
      },
      () => notifications.show('playbackFailed'),
      (speaking, error) => {
        if (ended) return
        store.setState({ speaking })
        if (error) notifications.show(error)
      },
    )
    instance.configure(settings)
    return instance
  }
  let playback = controller()

  function positionMs() {
    // The pinned phrase can still be visible after the next one has started.
    return pinned?.startMs ?? Math.round(video.currentTime * 1000)
  }

  function currentFrame() {
    return timeline.at(positionMs())
  }

  function renderTime() {
    const time = positionMs()
    const position = timeline.at(time)
    const active = pinned ? [pinned] : position.active
    const hideNativeCaptions = !!active.length || timeline.hasCueNear(time, captionMarginMs)
    // The overlay follows the native interval exactly. In silence the panel
    // can also follow parts already loaded for browsing ahead of playback.
    let panelCue = hovered && active.includes(hovered) ? hovered : active[0] ?? position.latest
    if (!active.length && extra.cues.length) {
      const additional = extra.at(Math.round(video.currentTime * 1000)).latest
      if ((additional?.endMs ?? -Infinity) > (panelCue?.endMs ?? -Infinity)) panelCue = additional
    }
    const canPrevious = adapter.capabilities.seek && position.previous !== undefined
    const canNext = adapter.capabilities.seek && position.next !== undefined
    const state = store.getState()
    if (
      state.canPrevious !== canPrevious ||
      state.canNext !== canNext ||
      state.hideNativeCaptions !== hideNativeCaptions ||
      state.panelCue !== panelCue ||
      state.active.length !== active.length ||
      state.active.some((cue, i) => cue !== active[i])
    ) {
      store.setState({ active, panelCue, canPrevious, canNext, hideNativeCaptions })
    }
  }

  function tick() {
    cancelAnimationFrame(frame)
    if (ended) return
    playback.sync()
    renderTime()
    if (!video.paused && !video.ended) frame = requestAnimationFrame(tick)
  }

  const unsubscribe = adapter.subscribe(target, (snapshot) => {
    const id = snapshot?.trackId ?? null
    const changed = id !== trackId || store.getState().language !== (snapshot?.language ?? '')
    if (snapshot?.supplemental) {
      if (changed) return
      if (snapshot.loadFailed && !subtitleError) notifications.show('subtitlesFailed')
      if (snapshot.loadFailed || snapshot.complete) subtitleError = !!snapshot.loadFailed
      if (snapshot.complete) store.setState({ complete: true })
      if (extra.merge(snapshot.rows)) {
        store.setState({ rows: transcript(timeline.cues, extra.cues) })
        renderTime()
      }
      return
    }
    if (changed) {
      timeline.reset()
      extra.reset()
      pinned = null
      hovered = null
      playback.dispose()
      playback = controller()
      trackId = id
      subtitleError = false
    }
    if (snapshot) {
      timeline.merge(snapshot.rows, (previous, next) => {
        if (pinned === previous) pinned = next
        if (hovered === previous) hovered = next
        playback.correct(previous, next)
      })
    }
    store.setState({
      rows: transcript(timeline.cues, extra.cues),
      language: snapshot?.language ?? '',
      complete: snapshot?.complete === true || (!changed && store.getState().complete),
    })
    tick()
  })
  for (const event of ['playing', 'pause', 'seeking', 'seeked', 'timeupdate', 'loadedmetadata', 'ended']) {
    video.addEventListener(event, tick, { signal: listeners.signal })
  }
  tick()

  return {
    store,
    target,
    get speech() {
      return playback.speech
    },
    layoutRoot: target.layoutRoot ?? target.player,
    positionMs,
    lines: createLineBuffer(lookup),
    lookup,
    notify: notifications.show,
    saveFailed,
    togglePhrase: (cue: Cue) => loadPhrases(cue),
    seekable: adapter.capabilities.seek,
    hasSidebar: adapter.capabilities.sidebar,
    stepPhrase(direction: 'previous' | 'next') {
      if (ended || !adapter.capabilities.seek) return false
      const start = currentFrame()[direction]
      if (start === undefined) return false
      playback.seek(start)
      return true
    },
    hover(cue: Cue | null) {
      hovered = cue
      playback.hover(cue)
      renderTime()
    },
    dictionary: (open: boolean) => playback.dictionary(open),
    replay: (cue: Cue, source: 'overlay' | 'sidebar') => {
      if (adapter.capabilities.seek) playback.replay(cue, source)
    },
    configure(next: Settings) {
      notifications.configure(next)
      settings = next
      store.setState({ settings: next })
      playback.configure(next)
    },
    dispose() {
      ended = true
      unsubscribe()
      listeners.abort()
      cancelAnimationFrame(frame)
      notifications.dispose()
      playback.dispose()
      unsubscribeLibrary()
    },
  }
}
export type Session = ReturnType<typeof createSession>
