import { decodeEntities } from '../subtitles/timeline'
import type { Direction, Failure } from './model'
import { retryAfter } from './retry'

type Translation = { text: string } | { error: Failure; wait?: number }

export async function requestMyMemory(
  text: string,
  direction: Direction,
  signal: AbortSignal,
  http: typeof fetch,
): Promise<Translation> {
  if (new TextEncoder().encode(text).length > 500) return { error: 'too-long' }
  if (!text.trim() || direction.source === direction.target) return { error: 'unsupported' }
  if (signal.aborted) return { error: 'temporary' }

  const url = new URL('https://api.mymemory.translated.net/get')
  url.searchParams.set('q', text)
  url.searchParams.set('langpair', `${direction.source}|${direction.target}`)
  let response: Response
  try {
    response = await http(url.href, {
      method: 'GET',
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    return { error: signal.aborted ? 'temporary' : 'offline' }
  }
  const json = await response.json().catch(() => null)
  if (signal.aborted) return { error: 'temporary' }
  const raw = json?.responseData?.translatedText
  const result = typeof raw === 'string' ? decodeEntities(raw) : ''
  // The service can put a quota notice inside translatedText even on HTTP 200.
  const warning = /^mymemory warning\b|used all available free translations/i
  const details = typeof json?.responseDetails === 'string' ? json.responseDetails.trim() : ''
  if (
    [true, 1, 'true', '1'].includes(json?.quotaFinished) ||
    warning.test(result) ||
    warning.test(details)
  ) {
    const reset = /next available in\s+(\d{1,2}) hours?\s+(\d{1,2}) minutes?\s+(\d{1,2}) seconds?/i
      .exec(details + ' ' + result)
    const seconds = reset ? Number(reset[1]) * 3600 + Number(reset[2]) * 60 + Number(reset[3]) : 86_400
    return { error: 'quota', wait: retryAfter(response, seconds * 1000) }
  }
  const status = response.ok ? json?.responseStatus : response.status
  if (status === 429 || status === '429') return { error: 'rate', wait: retryAfter(response, 60_000) }
  if ([401, '401', 403, '403'].includes(status)) return { error: 'denied', wait: 300_000 }
  if (status !== 200 && status !== '200') return { error: 'temporary', wait: retryAfter(response, 300_000) }
  const serviceError =
    /^(?:mymemory error|invalid (?:source|target) language|no translation found|query length limit exceeded)\b/i
  const markup = /<(?:!doctype|html|head|body|script|iframe)\b/i
  if (!/[^\s\p{C}]/u.test(result) || serviceError.test(result) || markup.test(result))
    return { error: 'temporary' }
  return { text: result }
}
