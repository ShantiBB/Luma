import type { RawCue } from '../../subtitles/timeline'
import type { TrackSnapshot } from '../adapter'
import { readTranscript, transcriptPlan } from './transcript'

export type KinoSnapshot = TrackSnapshot

type Track = EventTarget & {
  language: string
  label?: string
  mode?: string
  cues?: ArrayLike<RawCue> | null
}
type TrackList = EventTarget & { selected?: Track | null }

export function observeKinoTrack(
  player: HTMLElement,
  emit: (snapshot: KinoSnapshot | null) => void,
): () => void {
  const media = player as HTMLElement & { textTracks?: TrackList }
  const ids = new WeakMap<Track, string>()
  const anonymous = new WeakMap<RawCue, string>()
  const named = new Map<string, string>()
  let nextId = 0
  let list: TrackList | undefined
  let track: Track | null = null
  let previous: KinoSnapshot | null | undefined
  let unwatchList: (() => void) | undefined
  let unwatchTrack: (() => void) | undefined
  let preload: AbortController | undefined
  let complete = false

  // Keep the site's internal identifiers in the page world. A named cue may
  // be replaced with a new object; unnamed cues can also be edited in place.
  function cueId(cue: RawCue) {
    const id = (cue.id && named.get(cue.id)) || anonymous.get(cue) || 'cue-' + ++nextId
    if (cue.id) named.set(cue.id, id)
    else anonymous.set(cue, id)
    return id
  }

  function unchanged(rows: RawCue[], cues: ArrayLike<RawCue>) {
    return (
      rows.length === cues.length &&
      rows.every((row, i) => {
        const cue = cues[i]
        return (
          cue &&
          row.id === cueId(cue) &&
          row.startTime === cue.startTime &&
          row.endTime === cue.endTime &&
          row.text === cue.text
        )
      })
    )
  }

  function cancelPreload() {
    preload?.abort()
    preload = undefined
  }

  function fillGaps() {
    if (!player.hasAttribute?.('data-luma-panel')) return cancelPreload()
    if (complete || preload || !track || !previous) return
    const plan = transcriptPlan(player, track, previous.rows)
    if (!plan) return
    const { trackId, language, rows } = previous
    preload = new AbortController()
    const { signal } = preload
    function publish(additional: RawCue[], status?: 'complete' | 'failed') {
      if (
        signal.aborted ||
        stopped ||
        media.textTracks?.selected !== track ||
        previous?.trackId !== trackId ||
        previous.language !== language
      )
        return
      if (status === 'complete') complete = true
      emit({
        trackId,
        language,
        rows: additional,
        supplemental: true,
        ...(status === 'complete' && { complete: true }),
        ...(status === 'failed' && { loadFailed: true }),
      })
    }
    void readTranscript(plan, rows, signal, publish).then(
      (status) => {
        if (status === 'complete' || status === 'failed') publish([], status)
      },
      () => publish([], 'failed'),
    )
  }

  function watch(target: EventTarget | null | undefined, events: string[]) {
    if (!target?.addEventListener) return
    for (const type of events) target.addEventListener(type, schedule)
    return () => {
      for (const type of events) target.removeEventListener(type, schedule)
    }
  }

  function refresh() {
    const currentList = media.textTracks
    if (list !== currentList) {
      unwatchList?.()
      list = currentList
      unwatchList = watch(list, ['mode-change', 'change', 'add', 'remove'])
    }
    const selected = list?.selected ?? null
    if (track !== selected) {
      cancelPreload()
      unwatchTrack?.()
      track = selected
      unwatchTrack = watch(track, ['cue-change', 'add-cue', 'remove-cue', 'load', 'mode-change'])
    }
    if (!track || track.mode === 'disabled') {
      cancelPreload()
      if (previous !== null) {
        previous = null
        emit(null)
      }
      return
    }
    let trackId = ids.get(track)
    if (!trackId) {
      trackId = 'track-' + ++nextId
      ids.set(track, trackId)
    }
    const cues = track.cues ?? []
    if (
      previous?.trackId === trackId &&
      previous.language === track.language &&
      unchanged(previous.rows, cues)
    )
      return fillGaps()
    if (previous?.trackId !== trackId || previous.language !== track.language) {
      cancelPreload()
      complete = false
    }
    const rows = Array.from(cues, (cue) => ({
      id: cueId(cue),
      startTime: cue.startTime,
      endTime: cue.endTime,
      text: cue.text,
    }))
    previous = { trackId, language: track.language, rows }
    emit(previous)
    fillGaps()
  }
  let pending = false
  let stopped = false
  // A segment can add many cues synchronously.
  function schedule() {
    if (pending || stopped) return
    pending = true
    queueMicrotask(() => {
      pending = false
      if (!stopped) refresh()
    })
  }
  const unwatchPlayer = watch(player, ['text-track-change', 'text-tracks-change'])
  const panel = typeof MutationObserver === 'undefined' ? undefined : new MutationObserver(schedule)
  panel?.observe(player, { attributes: true, attributeFilter: ['data-luma-panel'] })
  refresh()
  // The custom element can upgrade later or replace its list without an event.
  const timer = setInterval(refresh, 2000)
  return () => {
    stopped = true
    cancelPreload()
    panel?.disconnect()
    clearInterval(timer)
    unwatchPlayer?.()
    unwatchList?.()
    unwatchTrack?.()
  }
}
