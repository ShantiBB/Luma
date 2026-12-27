import type { RawCue } from '../../subtitles/timeline'
import { parseVtt, trackOffset } from './vtt'

type Fragment = { url: string; start: number; end: number; cc?: number }
interface Playlist {
  name: string
  lang: string
  details?: { live: boolean; fragments: Fragment[] }
}
type HlsPlayer = HTMLElement & {
  provider?: { instance?: { subtitleTracks?: Playlist[]; subtitleTrack: number } }
}

function subtitleUrl(value: string) {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' &&
      url.hostname.endsWith('.cdntogo.net') &&
      !url.port &&
      !url.username &&
      !url.password &&
      /^\/hls\/.+\/subtitles\/.+\.vtt$/i.test(url.pathname)
    )
  } catch {
    return false
  }
}

// Only use the selected VOD playlist already resolved by the site's HLS player.
// Never pass signed segment addresses through the extension messaging bridge.
export function transcriptPlan(
  player: HlsPlayer,
  track: { label?: string; language: string },
  rows: RawCue[],
) {
  const hls = player.provider?.instance
  const selected = hls?.subtitleTracks?.[hls.subtitleTrack]
  if (
    !selected ||
    !track.label ||
    selected.name !== track.label ||
    selected.lang !== track.language ||
    selected.details?.live !== false
  )
    return
  const parts = selected.details.fragments
  if (!Array.isArray(parts) || !parts.length || parts.length > 32 || rows.length < 2) return
  let reference: Fragment | undefined
  let most = 1
  for (const part of parts) {
    if (
      !part ||
      !Number.isFinite(part.start) ||
      !Number.isFinite(part.end) ||
      part.end <= part.start ||
      part.cc !== parts[0]!.cc ||
      !subtitleUrl(part.url)
    )
      return
    // A crossing cue can occur in two adjacent segments. Count interior starts only.
    let count = 0
    for (const cue of rows) if (cue.startTime >= part.start && cue.startTime < part.end) count++
    if (count > most) {
      most = count
      reference = part
    }
  }
  // Two native cues are enough to calibrate a clock, never to prove coverage.
  if (reference) return { reference, remaining: parts.filter((part) => part !== reference) }
}

async function segment(part: Fragment, signal: AbortSignal) {
  const url = part.url
  if (!subtitleUrl(url)) return
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'force-cache',
  })
  if (!response.ok || !response.body) return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let bytes = 0
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    bytes += value.byteLength
    if (bytes > 1_000_000) {
      await reader.cancel()
      return
    }
    text += decoder.decode(value, { stream: true })
  }
  return parseVtt(text + decoder.decode())
}

export async function readTranscript(
  plan: NonNullable<ReturnType<typeof transcriptPlan>>,
  native: RawCue[],
  signal: AbortSignal,
  deliver: (rows: RawCue[]) => void,
) {
  if (signal.aborted) return
  const sample = await segment(plan.reference, signal).catch(() => undefined)
  if (!sample) return 'failed'
  const offset = trackOffset(sample.cues, native)
  if (offset === undefined) return 'partial'
  const key = (cue: RawCue) => Math.round(cue.startTime * 1000) + ':' + Math.round(cue.endTime! * 1000)
  const known = new Set(native.filter((cue) => cue.endTime !== null).map(key))
  let failed = false
  let complete = true
  for (const part of [plan.reference, ...plan.remaining]) {
    if (signal.aborted) return
    // A failed segment must not prevent later ones or native subtitle updates.
    const data = part === plan.reference ? sample : await segment(part, signal).catch(() => undefined)
    if (signal.aborted) return
    if (!data) {
      failed = true
      continue
    }
    // A valid silent segment is complete. Malformed or off-clock cues are not.
    const matching = data.cues
      .filter((cue) => cue.startTime < part.end && cue.endTime !== null && cue.endTime > part.start)
    if (!data.complete || matching.length !== data.cues.length) complete = false
    const rows = matching
      .map((cue) => ({ startTime: cue.startTime + offset, endTime: cue.endTime! + offset, text: cue.text }))
      .filter((cue) => !known.has(key(cue)))
    if (rows.length) deliver(rows)
  }
  return failed ? 'failed' : complete ? 'complete' : 'partial'
}
