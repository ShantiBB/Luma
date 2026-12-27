import 'fake-indexeddb/auto'
import { it, expect, vi } from 'vitest'
import { createTranslator } from '../src/translation/translator'
import { createLibrary } from '../src/library/phrases'
import { defaults } from '../src/library/settings'

const line = { kind: 'line' as const, language: 'eng', text: 'This is a test.' }
function setup() {
  const library = createLibrary(crypto.randomUUID())
  const http = vi.fn<typeof fetch>()
  const vault = {
    get: async (provider: string) => (provider === 'deepl' ? 'test:fx' : 'demo-key'),
    status: async () => ({ configured: true, unlocked: true }),
  }
  const engine = createTranslator(library, vault, http)
  return { library, http, vault, engine }
}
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
  expect(await engine.translate({ ...input, kind: 'word' }, defaults)).toMatchObject({ text: 'word' })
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
