import { decodeEntities, type RawCue } from '../../subtitles/timeline'

const timing =
  /^(\d{2,3}:[0-5]\d:[0-5]\d\.\d{3})[ \t]+-->[ \t]+(\d{2,3}:[0-5]\d:[0-5]\d\.\d{3})(?:[ \t].*)?$/

function toSeconds(timestamp: string) {
  const [hours, minutes, seconds] = timestamp.split(':').map(Number)
  return hours! * 3600 + minutes! * 60 + seconds!
}

// kino.watch uses absolute WebVTT timestamps. Leave markup and entities for Timeline.
export function parseVtt(source: string) {
  const invalid = { cues: [], complete: false }
  if (source.length > 1_000_000) return invalid
  const blocks = source
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .split(/\n(?:[ \t]*\n)+/)
  if (!/^WEBVTT(?:[ \t\n]|$)/.test(blocks[0]!) || blocks[0]!.includes('-->')) return invalid
  const cues: RawCue[] = []
  let complete = true
  for (let i = 1; i < blocks.length; i++) {
    if (!blocks[i]!.trim()) continue
    const lines = blocks[i]!.split('\n')
    if (/^(?:NOTE|STYLE|REGION)(?:[ \t]|$)/.test(lines[0]!)) continue
    const index = lines[0]!.includes('-->') ? 0 : 1
    const times = timing.exec(lines[index] ?? '')
    if (!times) {
      complete = false
      continue
    }
    const startTime = toSeconds(times[1]!)
    const endTime = toSeconds(times[2]!)
    const text = lines
      .slice(index + 1)
      .join('\n')
      .replace(/\n$/, '')
    if (endTime <= startTime || !text.trim() || text.length > 16_384) {
      complete = false
      continue
    }
    if (cues.length >= 5_000) return invalid
    cues.push({ startTime, endTime, text })
  }
  return { cues, complete }
}

// Repeated dialogue cannot uniquely identify a point on the player's clock.
// Duplicate records at segment boundaries are the same point.
function anchors(rows: readonly RawCue[]) {
  const result = new Map<string, RawCue | null>()
  for (const row of rows) {
    if (
      row.endTime === null ||
      !Number.isFinite(row.endTime - row.startTime) ||
      row.endTime <= row.startTime
    )
      continue
    const key = decodeEntities(row.text.replace(/<[^<>\n]*>/g, '')).replace(/\s+/g, ' ')
    if (!key) continue
    const previous = result.get(key)
    if (previous === undefined) result.set(key, row)
    else if (previous && (previous.startTime !== row.startTime || previous.endTime !== row.endTime))
      result.set(key, null)
  }
  return result
}

// Add this offset (seconds) to VTT timestamps. Only trust a small, constant
// adjustment verified against two or more independent native cue intervals.
export function trackOffset(segment: readonly RawCue[], native: readonly RawCue[]): number | undefined {
  const reference = anchors(native)
  const starts = new Set<number>()
  const samples: number[] = []
  for (const [key, cue] of anchors(segment)) {
    const match = reference.get(key)
    if (!match || !cue) continue
    const offset = match.startTime - cue.startTime
    if (Math.abs(offset) > 2 || Math.abs(match.endTime! - cue.endTime! - offset) > 0.002) continue
    starts.add(cue.startTime)
    samples.push(offset)
  }
  if (starts.size < 2) return
  samples.sort((a, b) => a - b)
  if (samples.at(-1)! - samples[0]! > 0.002) return
  return samples[Math.floor(samples.length / 2)]
}
