import { createStore } from 'zustand/vanilla'
import { Timeline, type Cue } from '../subtitles/timeline'
import { createPlayback } from '../playback/controller'
import type { PlatformAdapter, PlayerTarget } from '../platforms/adapter'
import type { Settings } from '../library/settings'
import type { SavedPhrase } from '../library/phrases'
import { requestPhrases } from '../library/requests'
import { observeLocalChanges } from '../library/local-changes'
type ErrorCode = 'unavailable' | 'playbackFailed'

type View = {
  active: readonly Cue[]
  canPrevious: boolean
  canNext: boolean
  rows: readonly Cue[]
  language: string
  error: ErrorCode | null
  phrases: SavedPhrase[]
  wordMarksRevision: number
  saving: boolean
  settings: Settings
}

export function createSession(adapter: PlatformAdapter, target: PlayerTarget, settings: Settings) {
  const { video } = target
  const timeline = new Timeline()
  const store = createStore<View>(() => ({
    active: [],
    canPrevious: false,
    canNext: false,
    rows: [],
    language: '',
    error: null,
    phrases: [],
    wordMarksRevision: 0,
    saving: true,
    settings,
  }))
  const listeners = new AbortController()
  let trackId: string | null = null
  let pinned: Cue | null = null
  let frame = 0
  let ended = false
  let notice: ReturnType<typeof setTimeout>

  async function loadPhrases(cue?: Cue) {
    if (ended || (cue && store.getState().saving)) return
    store.setState({ saving: true })
    const { videoId } = target
    try {
      const phrases = await requestPhrases(
        cue
          ? { type: 'phrases:toggle', videoId, language: store.getState().language, cue }
          : { type: 'phrases:list', videoId },
      )
      if (!ended) store.setState({ phrases })
    } catch {
      showError('unavailable')
    } finally {
      if (!ended) store.setState({ saving: false })
    }
  }
  void loadPhrases()
  const unsubscribeLibrary = observeLocalChanges((changes) => {
    if (changes.phrasesRevision) void loadPhrases()
    if (changes.wordMarksRevision) {
      store.setState((state) => ({ wordMarksRevision: state.wordMarksRevision + 1 }))
    }
  })

  function showError(text: ErrorCode) {
    if (ended) return
    clearTimeout(notice)
    store.setState({ error: text })
    notice = setTimeout(() => store.setState({ error: null }), 4000)
  }

  function controller() {
    const instance = createPlayback(
      video,
      (cue) => {
        if (ended) return
        pinned = cue
        renderTime()
      },
      () => showError('playbackFailed'),
    )
    instance.configure(settings)
    return instance
  }
  let playback = controller()

  function currentFrame() {
    // The pinned phrase can still be visible after the next one has started.
    return timeline.at(pinned?.startMs ?? Math.round(video.currentTime * 1000))
  }

  function renderTime() {
    const position = currentFrame()
    const active = pinned ? [pinned] : position.active
    const canPrevious = adapter.capabilities.seek && position.previous !== undefined
    const canNext = adapter.capabilities.seek && position.next !== undefined
    const state = store.getState()
    if (
      state.canPrevious !== canPrevious ||
      state.canNext !== canNext ||
      state.active.length !== active.length ||
      state.active.some((cue, i) => cue !== active[i])
    ) {
      store.setState({ active, canPrevious, canNext })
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
    if (id !== trackId || store.getState().language !== (snapshot?.language ?? '')) {
      timeline.reset()
      pinned = null
      playback.dispose()
      playback = controller()
      trackId = id
    }
    if (snapshot) timeline.merge(snapshot.rows)
    store.setState({ rows: timeline.cues, language: snapshot?.language ?? '' })
    tick()
  })
  for (const event of ['playing', 'pause', 'seeking', 'seeked', 'timeupdate', 'loadedmetadata', 'ended']) {
    video.addEventListener(event, tick, { signal: listeners.signal })
  }
  tick()

  return {
    store,
    target,
    togglePhrase: (cue: Cue) => loadPhrases(cue),
    seekable: adapter.capabilities.seek,
    stepPhrase(direction: 'previous' | 'next') {
      if (ended || !adapter.capabilities.seek) return
      const start = currentFrame()[direction]
      if (start === undefined) return
      playback.seek(start)
    },
    hover: (cue: Cue | null) => playback.hover(cue),
    dictionary: (open: boolean) => playback.dictionary(open),
    replay: (cue: Cue, source: 'overlay' | 'sidebar') => {
      if (adapter.capabilities.seek) playback.replay(cue, source)
    },
    configure(next: Settings) {
      settings = next
      store.setState({ settings: next })
      playback.configure(next)
    },
    dispose() {
      ended = true
      unsubscribe()
      listeners.abort()
      cancelAnimationFrame(frame)
      clearTimeout(notice)
      playback.dispose()
      unsubscribeLibrary()
    },
  }
}
export type Session = ReturnType<typeof createSession>
