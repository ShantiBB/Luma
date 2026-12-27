import type { RawCue } from '../../subtitles/timeline'

export function watchId(url: URL) {
  const id = url.searchParams.get('v')
  return url.pathname === '/watch' && id && /^[\w-]{11}$/.test(id) ? id : null
}

// Keep just the track identity. Signed URLs must never leave the page.
export function captionSource(input: string) {
  if (!input.includes('/api/timedtext')) return
  const url = URL.parse(input, 'https://www.youtube.com')
  if (url?.origin !== 'https://www.youtube.com' || url.pathname !== '/api/timedtext') return
  const params = url.searchParams
  const video = params.get('v')
  const lang = params.get('lang')
  const translated = params.get('tlang') || ''
  const name = params.get('name') || ''
  if (
    !video ||
    !/^[\w-]{11}$/.test(video) ||
    !lang ||
    !/^[\w-]{1,32}$/.test(lang) ||
    !/^[\w-]{0,32}$/.test(translated) ||
    name.length > 100 ||
    params.get('fmt') !== 'json3'
  )
    return
  return { video, lang, translated, name, auto: params.get('kind') === 'asr' }
}

export type Source = NonNullable<ReturnType<typeof captionSource>>

export function parseTimedText(input: unknown, auto: boolean): RawCue[] {
  if (typeof input === 'string') {
    if (!input || input.length > 8_000_000) return []
    try {
      input = JSON.parse(input)
    } catch {
      return []
    }
  }
  if (
    !input ||
    typeof input !== 'object' ||
    !('events' in input) ||
    !Array.isArray(input.events) ||
    input.events.length > 100_000
  )
    return []

  const rows: RawCue[] = []
  for (const event of input.events) {
    if (!Array.isArray(event?.segs)) continue
    const { tStartMs: start, dDurationMs: duration } = event
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(duration) ||
      duration <= 0 ||
      !Number.isSafeInteger(start + duration)
    )
      continue
    const text = event.segs
      .map((seg: { utf8?: unknown } | null) => (typeof seg?.utf8 === 'string' ? seg.utf8 : ''))
      .join('')
      .trim()
    if (!text || text.length > 16_384) continue
    const startTime = start / 1000
    // ASR rolls the old line up and keeps it visible underneath the new one.
    // Use each spoken line once, ignoring window events and newline-only appends.
    const previous = rows.at(-1)
    if (
      auto &&
      previous &&
      previous.startTime < startTime &&
      previous.endTime !== null &&
      previous.endTime > startTime
    )
      previous.endTime = startTime
    rows.push({ startTime, endTime: (start + duration) / 1000, text })
    if (rows.length > 30_000) return []
  }
  return rows
}
