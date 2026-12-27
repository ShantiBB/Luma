export type RawCue = { id?: string; startTime: number; endTime: number | null; text: string }
export type Cue = { startMs: number; endMs: number | null; text: string }

type Frame = {
  active: readonly Cue[]
  latest: Cue | undefined
  previous: number | undefined
  next: number | undefined
}

const entities: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
  quot: '"',
  apos: "'",
}

// Strip formatting before decoding, so escaped brackets remain literal text.
function plainText(text: string): string {
  const plain = text
    .replace(/\r\n?|<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:c|i|u|b|ruby|rt|v|lang)\b[^<>\n]*>|<(?:\d+:)?\d\d:\d\d\.\d{3}>/gi, '')
  return decodeEntities(plain)
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&([a-z]+|#\d+|#[xX][\da-fA-F]+);/g, (entity, name: string) => {
      if (!name.startsWith('#')) return Object.hasOwn(entities, name) ? entities[name]! : entity
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1))
      if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '�'
      return String.fromCodePoint(code)
    })
    .trim()
}

export class Timeline {
  private rows: Cue[] = []
  private readonly entries = new Map<string, { key: string; cue: Cue }>()
  private latestByEnd: (Cue | undefined)[] = []
  private cached?: Frame & { from: number; until: number }

  get cues(): readonly Cue[] {
    return this.rows
  }

  reset(): void {
    this.rows = []
    this.latestByEnd = []
    this.entries.clear()
    this.cached = undefined
  }

  merge(rows: readonly RawCue[]): boolean {
    let changed = false
    for (const { id, startTime, endTime, text } of rows) {
      const startMs = Math.round(startTime * 1000)
      const endMs = endTime === null ? null : Math.round(endTime * 1000)
      if (!Number.isSafeInteger(startMs)) continue
      if (endMs !== null && (!Number.isSafeInteger(endMs) || endMs <= startMs)) continue
      const key = `${startMs}:${endMs}:${text}`
      // A stable cue ID can outlive text and timing corrections. Without one,
      // keep simultaneous speakers distinct by their original text and times.
      const identity = id ? 'id:' + id : key
      if (this.entries.get(identity)?.key === key) continue
      const value = plainText(text)
      if (!value) continue
      this.entries.set(identity, { key, cue: { startMs, endMs, text: value } })
      changed = true
    }
    if (!changed) return false
    // Adjacent segments can supply the very same line under different IDs.
    const unique = new Map<string, Cue>()
    for (const { key, cue } of this.entries.values()) if (!unique.has(key)) unique.set(key, cue)
    const next = [...unique.values()].sort((a, b) => a.startMs - b.startMs)
    if (this.rows.length === next.length && this.rows.every((row, i) => row === next[i])) return false
    this.cached = undefined
    this.rows = next
    // Keep the cue itself so a seek into silence can find the last speaker,
    // even when a short cue started and ended inside a longer one.
    let latest: Cue | undefined
    this.latestByEnd = this.rows.map((cue) => {
      if (cue.endMs !== null && cue.endMs >= (latest?.endMs ?? -Infinity)) latest = cue
      return latest
    })
    return true
  }

  activeAt(positionMs: number): readonly Cue[] {
    return this.at(positionMs).active
  }

  at(positionMs: number): Frame {
    if (this.cached && this.cached.from <= positionMs && positionMs < this.cached.until) {
      return this.cached
    }

    const future = firstAfter(this.rows.length, (i) => this.rows[i]!.startMs, positionMs)
    const next = this.rows[future]?.startMs
    // Search prefix maxima so that long cues survive shorter, nested cues.
    const first = firstAfter(future, (i) => this.latestByEnd[i]?.endMs ?? -Infinity, positionMs)
    const active: Cue[] = []
    let until = next ?? Infinity
    for (let i = first; i < future; i++) {
      const cue = this.rows[i]!
      if (cue.endMs !== null && positionMs < cue.endMs) {
        active.push(cue)
        until = Math.min(until, cue.endMs)
      }
    }

    // Simultaneous speakers share one stop. In silence, keep the last start.
    let previousIndex = future - 1
    const current = this.rows[previousIndex]?.startMs
    if (current !== undefined && (current === positionMs || current === active.at(-1)?.startMs)) {
      while (this.rows[previousIndex]?.startMs === current) previousIndex--
      // A cue without an end is seekable but has no display interval.
      if (current !== active.at(-1)?.startMs) until = Math.min(until, current + 1)
    }
    const previous = this.rows[previousIndex]?.startMs
    this.cached = { from: positionMs, until, active, latest: this.latestByEnd[future - 1], previous, next }
    return this.cached
  }
}

export function captionText(active: readonly Cue[]) {
  return active.map((cue) => cue.text).join('\n')
}

// Predict the next captions as displayed, including simultaneous speakers
// and the remaining line when one speaker finishes before the other.
export function upcomingLines(
  rows: readonly Cue[],
  positionMs: number,
  active: readonly Cue[],
  limit: number,
) {
  let index = firstAfter(rows.length, (i) => rows[i]!.startMs, positionMs)
  let visible = active.slice()
  const lines: string[] = []
  while (lines.length < limit) {
    while (rows[index]?.endMs === null) index++
    let change = rows[index]?.startMs ?? Infinity
    for (const cue of visible) change = Math.min(change, cue.endMs ?? Infinity)
    if (change === Infinity) break
    visible = visible.filter((cue) => cue.endMs !== null && cue.endMs > change)
    while (rows[index]?.startMs === change) {
      const cue = rows[index++]!
      if (cue.endMs !== null) visible.push(cue)
    }
    if (visible.length) lines.push(captionText(visible))
  }
  return lines
}

function firstAfter(length: number, timeAt: (i: number) => number, position: number) {
  let lo = 0
  let hi = length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (timeAt(mid) <= position) lo = mid + 1
    else hi = mid
  }
  return lo
}
