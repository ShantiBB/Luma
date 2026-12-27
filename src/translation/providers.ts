import type { Direction, Failure, Provider } from './model'
import { decodeEntities } from '../subtitles/timeline'

type ResponseData = { text: string } | { error: Failure; wait?: number }

async function failure(response: Response): Promise<ResponseData> {
  const { status } = response
  const reason = await response
    .json()
    .then((json) => json?.error?.errors?.[0]?.reason)
    .catch(() => null)
  if (status === 456 || reason === 'dailyLimitExceeded' || reason === 'quotaExceeded')
    return { error: 'quota', wait: 24 * 60 * 60 * 1000 }
  if (status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded') {
    const raw = response.headers.get('Retry-After')
    const delay = !raw ? NaN : /^\d+$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - Date.now()
    return { error: 'rate', wait: Number.isFinite(delay) && delay > 0 ? delay : 60_000 }
  }
  if (status === 401 || status === 403 || reason === 'keyInvalid') return { error: 'denied', wait: 1e15 }
  return { error: 'temporary', wait: 300_000 }
}

export async function requestTranslation(
  provider: Provider,
  key: string,
  text: string,
  { source, target }: Direction,
  signal: AbortSignal,
  http: typeof fetch,
): Promise<ResponseData> {
  const deepl = provider === 'deepl'
  const url = deepl
    ? 'https://api-free.deepl.com/v2/translate'
    : 'https://translation.googleapis.com/language/translate/v2'
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (deepl) headers.Authorization = 'DeepL-Auth-Key ' + key
  else headers['X-Goog-Api-Key'] = key
  const body = deepl
    ? { text: [text], source_lang: source.toUpperCase(), target_lang: target === 'en' ? 'EN-US' : 'RU' }
    : { source, target, format: 'text', q: text }
  try {
    const response = await http(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) return failure(response)
    const json = await response.json().catch(() => null)
    const result = deepl ? json?.translations?.[0]?.text : json?.data?.translations?.[0]?.translatedText
    if (typeof result !== 'string' || !result.trim()) return { error: 'temporary' }
    return { text: deepl ? result.trim() : decodeEntities(result) }
  } catch {
    return { error: signal.aborted ? 'temporary' : 'offline' }
  }
}
