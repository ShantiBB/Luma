import type { PlatformAdapter, TrackSnapshot } from './adapter'
import type { RawCue } from '../subtitles/timeline'

const events = {
  active: 'luma:track:active',
  start: 'luma:track:subscribe',
  stop: 'luma:track:unsubscribe',
  data: 'luma:track:snapshot',
  ready: 'luma:track:ready',
}

// Activity is independent of the current player (SPA navigation, ads and early CC).
export function setTrackActivity(active: boolean) {
  document.dispatchEvent(new CustomEvent(events.active, { detail: active }))
}

function isRow(row: unknown): row is RawCue {
  return (
    typeof row === 'object' &&
    row !== null &&
    (!('id' in row) || (typeof row.id === 'string' && row.id.length > 0 && row.id.length <= 256)) &&
    'text' in row &&
    typeof row.text === 'string' &&
    row.text.length <= 16_384 &&
    'startTime' in row &&
    Number.isFinite(row.startTime) &&
    'endTime' in row &&
    (row.endTime === null || Number.isFinite(row.endTime))
  )
}

// A session id rejects stale events. The page can see it, so all values remain untrusted.
export function parseSnapshot(raw: unknown, session: string): TrackSnapshot | null | undefined {
  if (typeof raw !== 'string' || raw.length > 8_000_000) return
  try {
    const packet = JSON.parse(raw)
    if (packet?.session !== session) return
    const data = packet.data
    if (data === null) return null
    if (
      !data ||
      typeof data.trackId !== 'string' ||
      !data.trackId ||
      data.trackId.length > 256 ||
      typeof data.language !== 'string' ||
      data.language.length > 64 ||
      !Array.isArray(data.rows) ||
      data.rows.length > 30_000 ||
      !data.rows.every(isRow)
    )
      return
    return {
      trackId: data.trackId,
      language: data.language,
      rows: data.rows,
      ...(data.complete === true && { complete: true as const }),
      ...(data.loadFailed === true && { loadFailed: true as const }),
      ...(data.supplemental === true && { supplemental: true as const }),
    }
  } catch {
    return
  }
}

// The page sees only the player and the selected subtitles. No extension APIs run here.
export function exposeTrack(
  selector: string,
  observe: (player: HTMLElement, emit: (snapshot: TrackSnapshot | null) => void) => () => void,
  setActive?: (active: boolean) => void,
) {
  if (setActive) {
    document.addEventListener(events.active, (event) => {
      const active = (event as CustomEvent).detail
      if (typeof active === 'boolean') setActive(active)
    })
  }
  let stop: (() => void) | undefined
  document.addEventListener(events.start, (event) => {
    const player = event.target
    const session = (event as CustomEvent).detail
    if (
      !(player instanceof HTMLElement) ||
      !player.matches(selector) ||
      typeof session !== 'string' ||
      session.length > 64
    )
      return
    stop?.()
    const dispose = observe(player, (data) => {
      player.dispatchEvent(
        new CustomEvent(events.data, {
          detail: JSON.stringify({ session, data }),
        }),
      )
    })
    const unsubscribe = (e: Event) => {
      if ((e as CustomEvent).detail === session) stop?.()
    }
    player.addEventListener(events.stop, unsubscribe)
    stop = () => {
      player.removeEventListener(events.stop, unsubscribe)
      dispose()
      stop = undefined
    }
  })
  document.dispatchEvent(new Event(events.ready))
}

export const subscribe: PlatformAdapter['subscribe'] = ({ player }, receive) => {
  const session = crypto.randomUUID()
  const start = () =>
    player.dispatchEvent(new CustomEvent(events.start, { bubbles: true, detail: session }))
  const onData = (event: Event) => {
    if (event.target !== player) return
    const snapshot = parseSnapshot((event as CustomEvent).detail, session)
    if (snapshot !== undefined) receive(snapshot)
  }
  player.addEventListener(events.data, onData)
  document.addEventListener(events.ready, start)
  start()
  return () => {
    document.removeEventListener(events.ready, start)
    player.removeEventListener(events.data, onData)
    player.dispatchEvent(new CustomEvent(events.stop, { detail: session }))
  }
}
