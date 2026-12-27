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
  if (!Array.isArray(parts) || parts.length < 2 || parts.length > 32 || rows.length < 2) return
  const missing: Fragment[] = []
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
    if (count < 2) missing.push(part)
    if (count > most) {
      most = count
      reference = part
    }
  }
  if (reference && missing.length) return { reference, missing }
}

async function segment(part: Fragment, signal: AbortSignal) {
  const url = part.url
  if (!subtitleUrl(url)) return []
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
    cache: 'force-cache',
  })
  if (!response.ok || !response.body) return []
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
      return []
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
  const sample = await segment(plan.reference, signal)
  const offset = trackOffset(sample, native)
  if (offset === undefined) return
  for (const part of plan.missing) {
    if (signal.aborted) return
    // A failed segment must not prevent later ones or native subtitle updates.
    const cues = await segment(part, signal).catch(() => [])
    if (!cues.length || signal.aborted) continue
    // Only absolute timestamps on this track's clock are usable for replay.
    if (!cues.some((cue) => cue.startTime >= part.start && cue.startTime < part.end)) continue
    const rows = cues
      .filter((cue) => cue.startTime < part.end && cue.endTime !== null && cue.endTime > part.start)
      .map((cue) => ({ startTime: cue.startTime + offset, endTime: cue.endTime! + offset, text: cue.text }))
    if (rows.length) deliver(rows)
  }
}
