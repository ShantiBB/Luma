export type RawCue = { startTime: number; endTime: number | null; text: string }
export type Cue = { startMs: number; endMs: number | null; text: string }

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
  private readonly seen = new Set<string>()
  private latestEnds: number[] = []
  private cached?: { from: number; until: number; active: Cue[] }

  get cues(): readonly Cue[] {
    return this.rows
  }

  reset(): void {
    this.rows = []
    this.latestEnds = []
    this.seen.clear()
    this.cached = undefined
  }

  merge(rows: readonly RawCue[]): boolean {
    const added: Cue[] = []
    for (const { startTime, endTime, text } of rows) {
      const startMs = Math.round(startTime * 1000)
      const endMs = endTime === null ? null : Math.round(endTime * 1000)
      if (!Number.isSafeInteger(startMs)) continue
      if (endMs !== null && (!Number.isSafeInteger(endMs) || endMs <= startMs)) continue
      const key = `${startMs}:${endMs}:${text}`
      if (this.seen.has(key)) continue
      const value = plainText(text)
      if (!value) continue
      this.seen.add(key)
      added.push({ startMs, endMs, text: value })
    }
    if (!added.length) return false
    this.cached = undefined
    this.rows = this.rows.concat(added).sort((a, b) => a.startMs - b.startMs)
    let latestEnd = -Infinity
    this.latestEnds = this.rows.map(({ endMs }) => {
      if (endMs !== null) latestEnd = Math.max(latestEnd, endMs)
      return latestEnd
    })
    return true
  }

  activeAt(positionMs: number): readonly Cue[] {
    if (this.cached && this.cached.from <= positionMs && positionMs < this.cached.until) {
      return this.cached.active
    }

    // Search prefix maxima so that long cues survive shorter, nested cues.
    let lo = 0
    let hi = this.rows.length
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2)
      if (this.latestEnds[mid]! <= positionMs) lo = mid + 1
      else hi = mid
    }

    const active: Cue[] = []
    let until = Infinity
    for (let i = lo; i < this.rows.length; i++) {
      const cue = this.rows[i]!
      if (cue.startMs > positionMs) {
        until = Math.min(until, cue.startMs)
        break
      }
      if (cue.endMs !== null && positionMs < cue.endMs) {
        active.push(cue)
        until = Math.min(until, cue.endMs)
      }
    }
    this.cached = { from: positionMs, until, active }
    return active
  }
}
