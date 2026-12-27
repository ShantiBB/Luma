import type { Direction, Failure, Provider } from './model'
import { decodeEntities } from '../subtitles/timeline'
import { retryAfter } from './retry'

type ResponseData = { text: string } | { error: Failure; wait?: number }

const endpoints: Record<Provider, string> = {
  deepl: 'https://api-free.deepl.com/v2/translate',
  google: 'https://translation.googleapis.com/language/translate/v2',
  yandex: 'https://translate.api.cloud.yandex.net/translate/v2/translate',
}

// Luma accepts up to 16,384 UTF-16 units. Yandex accepts 10,000 characters per request.
function splitYandexCue(text: string) {
  const limit = 10_000
  if (text.length <= limit) return
  const chars = Array.from(text)
  if (chars.length <= limit) return
  let at = limit
  while (at > chars.length - limit && !/\s/u.test(chars[at]!)) at--
  if (at === chars.length - limit) at = limit
  const left = chars.slice(0, at).join('').trimEnd()
  const right = chars.slice(at).join('').trimStart()
  return { left, right, gap: text.slice(left.length, text.length - right.length) }
}

// https://docs.cloud.google.com/translate/quotas — a day may be 23 or 25 hours.
function untilPacificMidnight() {
  const pacific = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23',
  })
  const now = Date.now()
  const hour = 3_600_000
  let next = now - (now % hour) + hour
  while (pacific.format(next) !== '00') next += hour
  return next - now
}

async function failure(response: Response, provider: Provider): Promise<ResponseData> {
  const { status } = response
  const json = await response.json().catch(() => null)
  const reason = json?.error?.errors?.[0]?.reason
  const message = json?.error?.message ?? json?.message
  if (status === 456 || reason === 'dailyLimitExceeded' || reason === 'quotaExceeded' ||
      /daily limit exceeded|quota (?:limit )?exceeded/i.test(message)) {
    const reset = provider === 'google' ? untilPacificMidnight() : 86_400_000
    return { error: 'quota', wait: retryAfter(response, reset) }
  }
  if (status === 429 || reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' ||
      /rate limit exceeded/i.test(message)) {
    return { error: 'rate', wait: retryAfter(response, 60_000) }
  }
  if (status === 401 || status === 403 || reason === 'keyInvalid') return { error: 'denied', wait: 1e15 }
  return { error: 'temporary', wait: retryAfter(response, 300_000) }
}

export async function requestTranslation(
  provider: Provider,
  key: string,
  text: string,
  direction: Direction,
  signal: AbortSignal,
  http: typeof fetch,
): Promise<ResponseData> {
  const { source, target } = direction
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  let body: Record<string, unknown>
  switch (provider) {
    case 'deepl':
      headers.Authorization = 'DeepL-Auth-Key ' + key
      body = {
        text: [text],
        source_lang: source.toUpperCase(),
        target_lang: target === 'en' ? 'EN-US' : 'RU',
      }
      break
    case 'google':
      headers['X-Goog-Api-Key'] = key
      body = { source, target, format: 'text', q: text }
      break
    case 'yandex': {
      const parts = splitYandexCue(text)
      if (parts) {
        const left = await requestTranslation(provider, key, parts.left, direction, signal, http)
        if ('error' in left) return left
        if (signal.aborted) return { error: 'temporary' }
        const right = await requestTranslation(provider, key, parts.right, direction, signal, http)
        return 'error' in right ? right : { text: left.text + parts.gap + right.text }
      }
      // Service account API keys select their own folder. Never send account or key IDs.
      headers.Authorization = 'Api-Key ' + key
      body = { sourceLanguageCode: source, targetLanguageCode: target, texts: [text], format: 'PLAIN_TEXT' }
      break
    }
    default:
      return { error: 'unsupported' }
  }
  try {
    const response = await http(endpoints[provider], {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) return failure(response, provider)
    const json = await response.json().catch(() => null)
    const result =
      provider === 'google' ? json?.data?.translations?.[0]?.translatedText : json?.translations?.[0]?.text
    if (typeof result !== 'string' || !result.trim()) return { error: 'temporary' }
    return { text: provider === 'google' ? decodeEntities(result) : result.trim() }
  } catch {
    return { error: signal.aborted ? 'temporary' : 'offline' }
  }
}
