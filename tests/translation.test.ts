import 'fake-indexeddb/auto'
import { it, expect, vi } from 'vitest'
import { createTranslator } from '../src/translation/translator'
import { createLineBuffer, lookupId } from '../src/translation/lookup'
import { createLibrary } from '../src/library/phrases'
import { defaults, fallbackFor } from '../src/library/settings'

const line = { kind: 'line' as const, language: 'eng', text: 'This is a test.' }
function setup() {
  const library = createLibrary(crypto.randomUUID())
  const http = vi.fn<typeof fetch>()
  const vault = {
    get: async (provider: string) =>
      ({ deepl: 'test:fx', google: 'demo-key', yandex: 'demo-yandex' })[provider],
    status: async () => ({ configured: true }),
  }
  const engine = createTranslator(library, vault, http)
  return { library, http, vault, engine }
}

const yandex = { ...defaults, translator: 'yandex' as const, wordTranslator: 'yandex' as const }

it('reads both caches offline without spending quota and resumes with the primary when online', async () => {
  const { engine, http, library } = setup()
  const options = { ...defaults, autoFallback: true }
  const connection = { onLine: false }
  vi.stubGlobal('navigator', connection)
  try {
    await library.cache(JSON.stringify(['google', 'en', 'ru', 'line', line.text]), 'Из кеша')
    expect(await engine.translate(line, options)).toMatchObject({ cached: true, text: 'Из кеша' })
    expect(await engine.translate({ ...line, text: 'New' }, options)).toEqual({ error: 'offline' })
    expect(http).not.toHaveBeenCalled()
    expect(await library.reserveGoogle(450_000)).toBe(true)
    connection.onLine = true
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Снова работает' }] }))
    expect(await engine.translate(line, options)).toMatchObject({ provider: 'deepl', cached: false })
    expect(http).toHaveBeenCalledOnce()
  } finally {
    vi.unstubAllGlobals()
    library.close()
  }
})

it('waits for the quota reset supplied by the service before trying the primary again', async () => {
  const { engine, http, library } = setup()
  const reset = Date.parse('2026-01-03T08:00:00Z')
  const now = vi.spyOn(Date, 'now').mockReturnValue(reset - 5000)
  try {
    http.mockResolvedValueOnce(new Response(null, {
      status: 456,
      headers: { 'Retry-After': new Date(reset).toUTCString() },
    }))
    expect(await engine.translate(line, defaults)).toEqual({ error: 'quota' })
    now.mockReturnValue(reset - 1)
    expect(await engine.translate(line, defaults)).toEqual({ error: 'quota' })
    expect(http).toHaveBeenCalledOnce()
    now.mockReturnValue(reset)
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Работает' }] }))
    expect(await engine.translate(line, defaults)).toMatchObject({ provider: 'deepl', cached: false })
    expect(http).toHaveBeenCalledTimes(2)
  } finally {
    now.mockRestore()
    library.close()
  }
})

it('distinguishes Google quota and rate 403s from a rejected key and retries at Pacific midnight', async () => {
  const { engine, http, library } = setup()
  const reset = Date.parse('2026-07-12T07:00:00Z')
  const options = { ...defaults, translator: 'google' as const }
  const now = vi.spyOn(Date, 'now').mockReturnValue(reset - 5000)
  try {
    http.mockResolvedValueOnce(Response.json({ error: { message: 'Daily Limit Exceeded' } }, { status: 403 }))
    expect(await engine.translate(line, options)).toEqual({ error: 'quota' })
    now.mockReturnValue(reset - 1)
    expect(await engine.translate(line, options)).toEqual({ error: 'quota' })
    now.mockReturnValue(reset)
    http.mockResolvedValueOnce(Response.json({ error: { message: 'User Rate Limit Exceeded' } }, {
      status: 403,
      headers: { 'X-RateLimit-Reset': String(reset / 1000 + 2) },
    }))
    expect(await engine.translate(line, options)).toEqual({ error: 'rate' })
    now.mockReturnValue(reset + 2000)
    http.mockResolvedValueOnce(Response.json({ data: { translations: [{ translatedText: 'Снова работает' }] } }))
    expect(await engine.translate(line, options)).toMatchObject({ provider: 'google', cached: false })
    expect(http).toHaveBeenCalledTimes(3)
  } finally {
    now.mockRestore()
    library.close()
  }
})

it('does not send more text to a network provider after a transport failure', async () => {
  const { engine, http, library } = setup()
  const options = { ...defaults, autoFallback: true }
  http.mockRejectedValueOnce(new TypeError('Failed to fetch'))
  expect(await engine.translate(line, options)).toEqual({ error: 'offline' })
  expect(await engine.translate({ ...line, text: 'Next' }, options)).toEqual({ error: 'offline' })
  expect(http).toHaveBeenCalledOnce()
  engine.online()
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Основной' }] }))
  expect(await engine.translate(line, options)).toMatchObject({ provider: 'deepl', cached: false })
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('waits five minutes before retrying a service that returned a malformed response', async () => {
  const { engine, http, library } = setup()
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  try {
    http.mockResolvedValueOnce(Response.json({ translations: [] }))
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Снова работает' }] }))
    expect(await engine.translate(line, defaults)).toEqual({ error: 'temporary' })
    now.mockReturnValue(start + 299_999)
    expect(await engine.translate(line, defaults)).toEqual({ error: 'temporary' })
    expect(http).toHaveBeenCalledOnce()
    now.mockReturnValue(start + 300_000)
    expect(await engine.translate(line, defaults)).toMatchObject({ provider: 'deepl' })
    expect(http).toHaveBeenCalledTimes(2)
  } finally {
    now.mockRestore()
    library.close()
  }
})

it('can read the persistent line cache while scrolling without starting a translation', async () => {
  const { engine, http, library } = setup()
  const local = vi.fn(async () => ({ text: 'Chrome' }))
  const options = { ...defaults, translator: 'chrome' as const }
  expect(await engine.cachedLine(line, options)).toBeUndefined()
  expect(await engine.cachedLine(line, defaults)).toBeUndefined()
  await engine.translate(line, options, local)
  expect(await engine.cachedLine(line, options)).toEqual({ provider: 'chrome', text: 'Chrome', cached: true })
  expect(await engine.cachedLine(line, defaults)).toBeUndefined()
  expect(await engine.cachedLine(line, { ...options, enabled: false })).toBeUndefined()
  expect(local).toHaveBeenCalledOnce()
  expect(http).not.toHaveBeenCalled()
  library.close()
})

it('tells the player why a line used the backup, including when the backup was cached', async () => {
  const { engine, http, library } = setup()
  const options = { ...defaults, autoFallback: true }
  http.mockResolvedValueOnce(new Response(null, { status: 456 }))
  http.mockResolvedValueOnce(Response.json({ data: { translations: [{ translatedText: 'Резерв' }] } }))
  for (const cached of [false, true]) {
    expect(await engine.translate(line, options)).toMatchObject({
      primaryError: 'quota', provider: 'google', text: 'Резерв', cached,
    })
  }
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('keeps a paid translation available if the cache cannot grow', async () => {
  const { engine, http, library } = setup()
  vi.spyOn(library, 'cache').mockRejectedValueOnce(new DOMException('Full', 'QuotaExceededError'))
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Работает' }] }))
  expect(await engine.translate(line, defaults)).toMatchObject({
    provider: 'deepl', text: 'Работает', storageFull: true,
  })
  expect(http).toHaveBeenCalledOnce()
  library.close()
})

it('reuses a prepared backup during cooldown but restores the primary on replay of the same line', async () => {
  const { engine, http, library } = setup()
  const options = { ...defaults, autoFallback: true }
  const id = lookupId(line, options)
  const buffer = createLineBuffer((input) => engine.translate(input, options))
  const start = Date.now()
  const now = vi.spyOn(Date, 'now').mockReturnValue(start)
  try {
    http.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '15' } }))
    http.mockResolvedValueOnce(Response.json({ data: { translations: [{ translatedText: 'Резерв' }] } }))
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Основной' }] }))
    await buffer.load(line, id)
    expect(buffer.peek(id)).toMatchObject({ provider: 'google' })
    now.mockReturnValue(start + 14_999)
    expect(await buffer.load(line, id)).toMatchObject({ provider: 'google' })
    expect(http).toHaveBeenCalledTimes(2)
    now.mockReturnValue(start + 15_000)
    expect(await buffer.load(line, id)).toMatchObject({ provider: 'deepl' })
    expect(buffer.peek(id)).toMatchObject({ text: 'Основной' })
    expect(http).toHaveBeenCalledTimes(3)
  } finally {
    now.mockRestore()
    library.close()
  }
})

it('keeps a rejected key blocked when a different provider is edited', async () => {
  const { engine, http, library } = setup()
  http.mockResolvedValueOnce(new Response(null, { status: 403 }))
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Работает' }] }))
  expect(await engine.translate(line, defaults)).toEqual({ error: 'denied' })
  await engine.invalidate('google')
  expect(await engine.translate(line, defaults)).toEqual({ error: 'denied' })
  expect(http).toHaveBeenCalledOnce()
  await engine.invalidate('deepl')
  expect(await engine.translate(line, defaults)).toMatchObject({ provider: 'deepl', cached: false })
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('allows local translation as primary or fallback with saved API keys', async () => {
  const { engine, http, library } = setup()
  const local = vi.fn(async () => ({ text: 'Local' }))
  expect(await engine.translate(line, { ...defaults, translator: 'chrome' }, local)).toMatchObject({
    provider: 'chrome',
  })
  expect(http).not.toHaveBeenCalled()
  http.mockResolvedValueOnce(Response.json({}, { status: 429 }))
  const options = { ...yandex, autoFallback: true, fallbackTranslator: 'chrome' as const }
  expect(await engine.translate({ ...line, text: 'Another line' }, options, local)).toMatchObject({
    provider: 'chrome',
  })
  expect(local).toHaveBeenCalledTimes(2)
  library.close()
})

it('uses the service account API key for Yandex Translate v2 and caches plain text independently', async () => {
  const { engine, http, library } = setup()
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Текст &amp; тест' }] }))
  const reply = await engine.translate(line, yandex)
  expect(reply).toEqual({ text: 'Текст &amp; тест', provider: 'yandex', cached: false })
  const [url, opts] = http.mock.calls[0]!
  expect(url).toBe('https://translate.api.cloud.yandex.net/translate/v2/translate')
  expect(opts).toMatchObject({ method: 'POST', credentials: 'omit', cache: 'no-store', redirect: 'error' })
  const headers = new Headers(opts?.headers)
  expect(headers.get('Authorization')).toBe('Api-Key demo-yandex')
  expect(headers.has('X-Goog-Api-Key')).toBe(false)
  expect(JSON.parse(String(opts?.body))).toEqual({
    sourceLanguageCode: 'en',
    targetLanguageCode: 'ru',
    texts: [line.text],
    format: 'PLAIN_TEXT',
  })
  expect(await engine.translate(line, yandex)).toEqual({ ...reply, cached: true })
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Другой перевод' }] }))
  expect(await engine.translate(line, defaults)).toMatchObject({ provider: 'deepl', cached: false })
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('keeps Yandex requests within the 10,000 character limit for long cues', async () => {
  const { engine, http, library } = setup()
  const text = 'я'.repeat(8000) + '\n' + 'а'.repeat(7999)
  http.mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body))
    expect(body.sourceLanguageCode).toBe('ru')
    expect(body.targetLanguageCode).toBe('en')
    expect(body.texts.join('').length).toBeLessThanOrEqual(10_000)
    return Response.json({ translations: [{ text: body.texts[0] }] })
  })
  expect(await engine.translate({ ...line, text, language: 'rus' }, yandex)).toMatchObject({ text })
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('uses only the selected backup and keeps the previous DeepL/Google defaults', async () => {
  const { engine, http, library } = setup()
  expect(fallbackFor(defaults)).toBe('google')
  expect(fallbackFor({ ...defaults, translator: 'google' })).toBe('deepl')
  http.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect(await engine.translate(line, yandex)).toEqual({ error: 'denied' })
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Резерв' }] }))
  expect(
    await engine.translate(line, { ...yandex, autoFallback: true, fallbackTranslator: 'deepl' }),
  ).toMatchObject({ provider: 'deepl', text: 'Резерв' })
  expect(http.mock.calls.map(([url]) => new URL(String(url)).hostname)).toEqual([
    'translate.api.cloud.yandex.net',
    'api-free.deepl.com',
  ])
  library.close()
})

it('checks Yandex access without cache or fallback and clears a denial after the role is granted', async () => {
  const { engine, http, library } = setup()
  const word = { kind: 'word' as const, language: 'en', text: 'hello' }
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'привет' }] }))
  await engine.translate(word, yandex)
  http.mockResolvedValueOnce(new Response(null, { status: 403 }))
  expect(await engine.translate(line, yandex)).toEqual({ error: 'denied' })
  http.mockResolvedValueOnce(new Response(null, { status: 401 }))
  expect(await engine.testYandex()).toEqual({ error: 'denied' })
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'тестовый ответ' }] }))
  expect(await engine.testYandex()).toEqual({ ok: true })
  expect(await engine.translate(word, yandex)).toMatchObject({ cached: true, text: 'привет' })
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Доступ восстановлен' }] }))
  expect(await engine.translate(line, yandex)).toMatchObject({ text: 'Доступ восстановлен' })
  expect(http).toHaveBeenCalledTimes(5)
  library.close()
})

it('does not send anything to Yandex without a saved key or accept empty results', async () => {
  const { engine, vault, http, library } = setup()
  vi.spyOn(vault, 'get').mockResolvedValueOnce(undefined)
  expect(await engine.testYandex()).toEqual({ error: 'missing-key' })
  expect(http).not.toHaveBeenCalled()
  http.mockResolvedValueOnce(Response.json({ translations: [] }))
  expect(await engine.testYandex()).toEqual({ error: 'temporary' })
  library.close()
})
it('DeepL Free uses a private POST and shares a translation across repeated requests', async () => {
  const { engine, http, library } = setup()
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Это тест.' }] }))
  const [a, b] = await Promise.all([engine.translate(line, defaults), engine.translate(line, defaults)])
  expect(a).toMatchObject({ text: 'Это тест.', provider: 'deepl' })
  expect(b).toEqual(a)
  expect(http).toHaveBeenCalledTimes(1)
  const [url, options] = http.mock.calls[0]!
  expect(url).toBe('https://api-free.deepl.com/v2/translate')
  expect(options).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' })
  expect(new Headers(options?.headers).get('authorization')).toBe('DeepL-Auth-Key test:fx')
  expect(JSON.parse(String(options?.body))).toEqual({
    source_lang: 'EN',
    target_lang: 'RU',
    text: [line.text],
  })
  expect(await engine.translate(line, defaults)).toMatchObject({ text: 'Это тест.', cached: true })
  expect(http).toHaveBeenCalledTimes(1)
  library.close()
})

it('Google Basic posts plain text in reverse direction, keeps its key out of URLs and decodes once', async () => {
  const { engine, http, library } = setup()
  http.mockResolvedValueOnce(
    Response.json({ data: { translations: [{ translatedText: 'Don&#39;t &amp; go!' }] } }),
  )
  const result = await engine.translate(
    { ...line, language: 'ru-RU', text: 'Не уходи!' },
    { ...defaults, translator: 'google' },
  )
  expect(result).toMatchObject({ text: "Don't & go!", provider: 'google' })
  const [url, opts] = http.mock.calls[0]!
  expect(url).toBe('https://translation.googleapis.com/language/translate/v2')
  expect(new Headers(opts?.headers).get('x-goog-api-key')).toBe('demo-key')
  expect(JSON.parse(String(opts?.body))).toEqual({
    source: 'ru',
    target: 'en',
    format: 'text',
    q: 'Не уходи!',
  })
  library.close()
})

it('fallback is opt-in and cached for that provider, retries primary after Retry-After', async () => {
  const { engine, http, library } = setup()
  const now = vi.spyOn(Date, 'now')
  const later = Date.now() + 125_000
  try {
    http.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '120' } }))
    expect(await engine.translate(line, defaults)).toEqual({ error: 'rate' })
    expect(http).toHaveBeenCalledTimes(1)
    http.mockResolvedValueOnce(Response.json({ data: { translations: [{ translatedText: 'Резерв' }] } }))
    expect(await engine.translate(line, { ...defaults, autoFallback: true })).toMatchObject({
      text: 'Резерв',
      provider: 'google',
    })
    expect(await engine.translate(line, defaults)).toEqual({ error: 'rate' })
    now.mockReturnValue(later)
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Основной' }] }))
    expect(await engine.translate(line, { ...defaults, autoFallback: true })).toMatchObject({
      text: 'Основной',
      provider: 'deepl',
    })
  } finally {
    now.mockRestore()
    library.close()
  }
})

it('the free-use guard stops Google before it can consume excess quota', async () => {
  const { engine, http, library } = setup()
  expect(await library.reserveGoogle(449_999)).toBe(true)
  expect(await engine.translate(line, { ...defaults, translator: 'google' })).toEqual({ error: 'quota' })
  expect(http).not.toHaveBeenCalled()
  library.close()
})

it('deduplicates within a provider, language pair and kind but never crosses their boundaries', async () => {
  const { engine, http, library } = setup()
  const input = { ...line, text: 'Test' }
  for (const answer of ['word', 'line', 'reverse'])
    http.mockResolvedValueOnce(Response.json({ translations: [{ text: answer }] }))
  expect(
    await engine.translate({ ...input, kind: 'word' }, { ...defaults, wordTranslator: 'deepl' }),
  ).toMatchObject({ text: 'word' })
  expect(await engine.translate(input, defaults)).toMatchObject({ text: 'line' })
  expect(await engine.translate({ ...input, language: 'rus' }, defaults)).toMatchObject({ text: 'reverse' })
  expect(await engine.translate({ ...input, language: 'en-US' }, defaults)).toMatchObject({
    text: 'line',
    cached: true,
  })
  expect(await engine.translate({ ...input, language: 'fra' }, defaults)).toEqual({ error: 'unsupported' })
  expect(await engine.translate(input, { ...defaults, enabled: false })).toEqual({ error: 'disabled' })
  expect(http).toHaveBeenCalledTimes(3)
  library.close()
})

it('locking aborts the request without contacting a fallback or caching a late response', async () => {
  const { engine, http, library } = setup()
  const started = Promise.withResolvers<AbortSignal>()
  const finish = Promise.withResolvers<Response>()
  http.mockImplementationOnce(async (_, init) => {
    started.resolve(init!.signal!)
    return finish.promise
  })
  const pending = engine.translate(line, { ...defaults, autoFallback: true })
  const signal = await started.promise
  await engine.invalidate()
  expect(signal.aborted).toBe(true)
  finish.resolve(Response.json({ translations: [{ text: 'stale' }] }))
  expect(await pending).toEqual({ error: 'disabled' })
  expect(http).toHaveBeenCalledTimes(1)
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'fresh' }] }))
  expect(await engine.translate(line, defaults)).toMatchObject({ text: 'fresh' })
  library.close()
})
