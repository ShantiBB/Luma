import { expect, it, vi } from 'vitest'
import { requestMyMemory } from '../src/translation/mymemory'

const en = { source: 'en', target: 'ru' } as const
const ru = { source: 'ru', target: 'en' } as const
const signal = new AbortController().signal
const success = { responseStatus: 200, quotaFinished: false, responseData: { translatedText: 'Привет' } }

it('sends one anonymous GET with just the text and the language pair', async () => {
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json(success))
  const text = 'Hi! &de=no+thanks? #1\n你好'
  expect(await requestMyMemory(text, en, signal, http)).toEqual({ text: 'Привет' })
  expect(http).toHaveBeenCalledTimes(1)
  const [input, init] = http.mock.calls[0]!
  const url = new URL(String(input))
  expect(url.origin + url.pathname).toBe('https://api.mymemory.translated.net/get')
  expect([...url.searchParams]).toEqual([
    ['q', text],
    ['langpair', 'en|ru'],
  ])
  expect(init).toEqual({
    method: 'GET',
    signal,
    credentials: 'omit',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
  })
})

it('accepts 500 bytes and rejects 501 UTF-8 bytes without truncating, splitting or retrying', async () => {
  const text = 'ю'.repeat(248) + '🌞'
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      Response.json({ responseStatus: '200', responseData: { translatedText: '  Sun &amp; sky  ' } }),
    )
  expect(await requestMyMemory(text + '!', ru, signal, http)).toEqual({ error: 'too-long' })
  expect(http).not.toHaveBeenCalled()
  expect(await requestMyMemory(text, ru, signal, http)).toEqual({ text: 'Sun & sky' })
  const params = new URL(String(http.mock.calls[0]![0])).searchParams
  expect(params.get('q')).toBe(text)
  expect(params.get('langpair')).toBe('ru|en')
})

it('treats a quota flag or warning in a successful response as exhausted quota', async () => {
  for (const fields of [
    { quotaFinished: true },
    { quotaFinished: 'true', responseStatus: '429' },
    { responseDetails: 'YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY' },
    { responseData: { translatedText: ' MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS' } },
  ]) {
    const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ ...success, ...fields }))
    const result = await requestMyMemory('Hi', en, signal, http)
    expect(result).toMatchObject({ error: 'quota', wait: expect.any(Number) })
    expect(http).toHaveBeenCalledTimes(1)
  }
})

it('uses the reset countdown in a quota warning when MyMemory omits Retry-After', async () => {
  const responseDetails = 'MYMEMORY WARNING: NEXT AVAILABLE IN 01 HOURS 02 MINUTES 03 SECONDS'
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({
    responseStatus: 429, quotaFinished: true, responseDetails,
  }))
  expect(await requestMyMemory('Hi', en, signal, http)).toEqual({ error: 'quota', wait: 3_723_000 })
})

it('checks HTTP and application statuses and honors Retry-After without retries', async () => {
  const http = vi.fn<typeof fetch>()
  http.mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '12' } }))
  expect(await requestMyMemory('Hi', en, signal, http)).toEqual({ error: 'rate', wait: 12_000 })
  http.mockResolvedValueOnce(Response.json({ ...success, responseStatus: '429' }))
  expect(await requestMyMemory('Hi', en, signal, http)).toMatchObject({ error: 'rate' })
  http.mockResolvedValueOnce(Response.json({ ...success, responseStatus: 403 }))
  expect(await requestMyMemory('Hi', en, signal, http)).toMatchObject({ error: 'denied' })
  http.mockResolvedValueOnce(Response.json(success, { status: 503 }))
  expect(await requestMyMemory('Hi', en, signal, http)).toMatchObject({ error: 'temporary' })
  http.mockResolvedValueOnce(Response.json({ ...success, responseStatus: 500 }))
  expect(await requestMyMemory('Hi', en, signal, http)).toMatchObject({ error: 'temporary' })
  expect(http).toHaveBeenCalledTimes(5)
})

it('rejects invalid JSON, missing status, service messages, markup and empty translations', async () => {
  const http = vi.fn<typeof fetch>()
  for (const response of [
    new Response('not JSON'),
    Response.json({ responseData: success.responseData }),
    ...[
      null,
      { text: 'wrong field' },
      '  ',
      '&nbsp;',
      '&#8203;',
      '<html>Bad gateway</html>',
      'MYMEMORY ERROR: TRANSLATION FAILED',
      'INVALID TARGET LANGUAGE',
      'NO TRANSLATION FOUND',
    ].map((translatedText) => Response.json({ ...success, responseData: { translatedText } })),
  ]) {
    http.mockResolvedValueOnce(response)
    expect(await requestMyMemory('Hi', en, signal, http)).toMatchObject({ error: 'temporary' })
  }
})

it('does not send an empty or cancelled request and redacts failed requests', async () => {
  const http = vi.fn<typeof fetch>()
  expect(await requestMyMemory('  ', en, signal, http)).toEqual({ error: 'unsupported' })
  expect(await requestMyMemory('Hi', en, AbortSignal.abort(), http)).toEqual({ error: 'temporary' })
  expect(http).not.toHaveBeenCalled()
  http.mockRejectedValueOnce(new Error('failed URL with sensitive text'))
  expect(await requestMyMemory('Hi', en, signal, http)).toEqual({ error: 'offline' })
  const controller = new AbortController()
  http.mockImplementationOnce(async () => {
    controller.abort()
    return Response.json(success)
  })
  expect(await requestMyMemory('Hi', en, controller.signal, http)).toEqual({ error: 'temporary' })
  expect(http).toHaveBeenCalledTimes(2)
})
