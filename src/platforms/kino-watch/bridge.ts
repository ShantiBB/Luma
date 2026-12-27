import type { KinoSnapshot } from './page'
import type { RawCue } from '../../subtitles/timeline'

export const events = {
  start: 'luma:kino:subscribe',
  stop: 'luma:kino:unsubscribe',
  data: 'luma:kino:snapshot',
  ready: 'luma:kino:ready',
}

function isRow(row: unknown): row is RawCue {
  return (
    typeof row === 'object' &&
    row !== null &&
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
export function parseSnapshot(raw: unknown, session: string): KinoSnapshot | null | undefined {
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
      ...(data.supplemental === true && { supplemental: true as const }),
    }
  } catch {
    return
  }
}
