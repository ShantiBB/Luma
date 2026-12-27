import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { createLibrary } from '../src/library/phrases'
import { defaults } from '../src/library/settings'
import { createTranslator } from '../src/translation/translator'
import { usePackagedDictionaries } from './fixtures/dictionaries'

afterEach(() => vi.unstubAllGlobals())

const word = { kind: 'word', text: 'Bank', language: 'eng' } as const
const options = { ...defaults, wordTranslator: 'freeDictionary', autoFallback: true } as const
function setup() {
  const library = createLibrary(crypto.randomUUID())
  const http = vi.fn<typeof fetch>()
  const get = vi.fn(async () => 'fake')
  const engine = createTranslator(library, { get, status: async () => ({ configured: true }) }, http)
  return { library, http, get, engine }
}

it('shares a case-insensitive entry across hover and click without touching the phrase provider', async () => {
  const { library, http, get, engine } = setup()
  const ru = (word: string) => ({ language: { code: 'ru' }, word })
  http.mockResolvedValueOnce(
    Response.json({
      entries: [
        {
          senses: [
            {
              translations: [ru('банк'), ru('Ба́нк'), { language: { code: 'es' }, word: 'banco' }],
              subsenses: [{ translations: [ru('берег')] }],
            },
          ],
        },
      ],
      source: { url: 'https://example.invalid/' },
    }),
  )
  const [a, b] = await Promise.all([
    engine.translate(word, options),
    engine.translate({ ...word, text: 'bank' }, options),
  ])
  expect(a).toEqual(b)
  expect(a).toMatchObject({
    entry: { meanings: ['банк', 'берег'], source: 'https://en.wiktionary.org/wiki/bank' },
  })
  expect(await engine.translate(word, options)).toMatchObject({
    cached: true,
    entry: { meanings: ['банк', 'берег'] },
  })
  expect(http).toHaveBeenCalledTimes(1)
  expect(http.mock.calls[0]?.[1]?.headers).toBeUndefined()
  expect(get).not.toHaveBeenCalled()
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'Фраза' }] }))
  expect(await engine.translate({ ...word, kind: 'line' }, options)).toMatchObject({ provider: 'deepl' })
  library.close()
})

it('uses English glosses for Russian input and prevents unsupported dictionary calls', async () => {
  const { library, http, engine } = setup()
  const russian = { ...word, language: 'ru', text: 'Ключ' }
  http.mockResolvedValueOnce(
    Response.json({ entries: [{ senses: [{ definition: 'key' }, { definition: 'spring' }] }] }),
  )
  expect(await engine.translate(russian, options)).toMatchObject({ entry: { meanings: ['key', 'spring'] } })
  expect(await engine.translate({ ...word, text: 'two words' }, options)).toEqual({ error: 'unsupported' })
  expect(http).toHaveBeenCalledTimes(1)
  library.close()
})

it('never bills a fallback for explicit extra meanings or rate limits', async () => {
  const { library, http, engine, get } = setup()
  http
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
  expect(await engine.translate(word, options, undefined, true)).toEqual({ error: 'no-entry' })
  expect(await engine.translate({ ...word, text: 'next' }, options)).toEqual({ error: 'rate' })
  expect(await engine.translate({ ...word, text: 'other' }, options)).toEqual({ error: 'rate' })
  expect(http).toHaveBeenCalledTimes(2)
  expect(get).not.toHaveBeenCalled()
  library.close()
})

it('reuses an empty dictionary result while a word is revisited, until cache invalidation', async () => {
  const { library, http, engine } = setup()
  http.mockResolvedValueOnce(Response.json({ entries: [] }))
  const local = vi.fn(async () => ({ text: 'банк' }))
  const settings = { ...options, translator: 'chrome' } as const
  for (const text of ['Bank', 'bank']) {
    expect(await engine.translate({ ...word, text }, settings, local)).toMatchObject({ provider: 'chrome' })
  }
  expect(http).toHaveBeenCalledTimes(1)
  await engine.invalidate()
  http.mockResolvedValueOnce(Response.json({ entries: [] }))
  expect(await engine.translate(word, settings, local)).toMatchObject({ provider: 'chrome' })
  expect(http).toHaveBeenCalledTimes(2)
  library.close()
})

it('tries the primary then Chrome on a miss', async () => {
  const { library, http, engine } = setup()
  http
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
  const local = vi.fn(async () => ({ text: 'банк' }))
  expect(await engine.translate(word, options, local)).toMatchObject({ provider: 'chrome', text: 'банк' })
  expect(http).toHaveBeenCalledTimes(2)
  expect(local).toHaveBeenCalledTimes(1)
  library.close()
})
it('stops at the first successful translation', async () => {
  const { library, http, engine } = setup()
  http
    .mockResolvedValueOnce(Response.json({ entries: [] }))
    .mockResolvedValueOnce(Response.json({ translations: [{ text: 'банк' }] }))
  const local = vi.fn()
  expect(await engine.translate(word, options, local)).toMatchObject({ provider: 'deepl' })
  expect(local).not.toHaveBeenCalled()
  library.close()
})
it('uses the Azure region and returns multiple translations', async () => {
  const { library, http, engine } = setup()
  http.mockResolvedValueOnce(
    Response.json([{ translations: [{ displayTarget: 'банк' }, { displayTarget: 'берег' }] }]),
  )
  expect(
    await engine.translate(word, { ...options, wordTranslator: 'microsoft', microsoftRegion: 'eastus' }),
  ).toMatchObject({ entry: { meanings: ['банк', 'берег'] } })
  expect(http.mock.calls[0]?.[1]).toMatchObject({
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': 'fake', 'Ocp-Apim-Subscription-Region': 'eastus' },
    body: JSON.stringify([{ Text: 'bank' }]),
  })
  library.close()
})

it('tries Chrome if the primary echoes the untranslated word', async () => {
  const { library, http, engine } = setup()
  http
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ translations: [{ text: 'bank' }] }))
  expect(await engine.translate(word, options, async () => ({ text: 'банк' }))).toMatchObject({
    provider: 'chrome',
  })
  library.close()
})
it('only tries Chrome once when it is already the primary', async () => {
  const { library, http, engine } = setup()
  http.mockResolvedValueOnce(new Response(null, { status: 404 }))
  const local = vi.fn(async () => ({ error: 'chrome-unavailable' }) as const)
  await engine.translate(word, { ...options, translator: 'chrome' }, local)
  expect(local).toHaveBeenCalledTimes(1)
  library.close()
})

it('uses Chrome instead of MyMemory on a dictionary miss', async () => {
  const { library, http, engine } = setup()
  http.mockResolvedValueOnce(Response.json({ entries: [] }))
  const local = vi.fn(async () => ({ text: 'банк' }))
  expect(await engine.translate(word, { ...options, translator: 'mymemory' }, local)).toMatchObject({
    provider: 'chrome',
  })
  expect(http).toHaveBeenCalledTimes(1)
  expect(local).toHaveBeenCalledTimes(1)
  library.close()
})

it('tries the primary translator after two misses and caches its successful word translation', async () => {
  usePackagedDictionaries()
  const { library, http, engine } = setup()
  const unknown = { ...word, text: 'LumaTest' }
  const local = vi.fn()
  http.mockResolvedValueOnce(Response.json({ translations: [{ text: 'ЛумаТест' }] }))
  for (const cached of [false, true]) {
    expect(await engine.translate(unknown, defaults, local)).toMatchObject({
      provider: 'deepl',
      text: 'ЛумаТест',
      cached,
    })
  }
  expect(http).toHaveBeenCalledTimes(1)
  expect(local).not.toHaveBeenCalled()
  library.close()
})

it.each(['mymemory', 'google'] as const)(
  'finishes a default word lookup with Chrome instead of the %s line fallback',
  async (fallbackTranslator) => {
    usePackagedDictionaries()
    const { library, http, engine } = setup()
    http.mockResolvedValueOnce(new Response(null, { status: 503 }))
    const local = vi.fn(async () => ({ text: 'ЛумаТест' }))
    const result = await engine.translate(
      { ...word, text: 'LumaTest' },
      { ...defaults, autoFallback: true, fallbackTranslator },
      local,
    )
    expect(result).toMatchObject({ provider: 'chrome', text: 'ЛумаТест' })
    expect(http).toHaveBeenCalledTimes(1)
    expect(local).toHaveBeenCalledTimes(1)
    library.close()
  },
)

it('filters broken translations before the six-meaning limit and visits nested senses in order', async () => {
  const { library, http, engine } = setup()
  const ru = (word: string) => ({ language: { code: 'ru' }, word })
  http.mockResolvedValueOnce(
    Response.json({
      entries: [
        {
          senses: [
            {
              translations: [
                'bank',
                '!',
                '[[банк]]',
                '<g>банк</g>',
                'банки)',
                'https://test.invalid/банк',
              ].map(ru),
            },
            { subsenses: [{ translations: [ru('ба́нк'), ru('Банк')] }] },
            { translations: [ru('берег')] },
          ],
        },
      ],
    }),
  )
  expect(await engine.translate(word, options)).toMatchObject({ entry: { meanings: ['банк', 'берег'] } })
  library.close()
})

it('skips Russian inflection notices, including ones cached by previous versions', async () => {
  const { library, http, engine } = setup()
  const russian = { ...word, language: 'ru', text: 'книги' }
  const grammar = 'inflection of кни́га (kníga):'
  await library.cache(
    JSON.stringify(['freeDictionary', 'ru', 'en', 'word', 'книги']),
    JSON.stringify({ meanings: [grammar], source: 'https://en.wiktionary.org/wiki/книги' }),
  )
  http.mockResolvedValueOnce(
    Response.json({
      entries: [
        {
          senses: [
            { definition: grammar, subsenses: [{ definition: 'genitive singular', tags: ['form of'] }] },
          ],
        },
      ],
    }),
  )
  const local = vi.fn(async () => ({ text: 'books' }))
  expect(await engine.translate(russian, { ...options, translator: 'chrome' }, local)).toMatchObject({
    provider: 'chrome',
    text: 'books',
  })
  expect(http).toHaveBeenCalledTimes(1)
  library.close()
})

it('converts Russian glosses to distinct short meanings and ignores unrelated letter entries', async () => {
  const { library, http, engine } = setup()
  http.mockResolvedValueOnce(
    Response.json({
      entries: [
        { partOfSpeech: 'character', senses: [{ definition: 'A Cyrillic letter.' }] },
        { senses: [{ definition: '(informal) hello, hi' }, { definition: 'hi (informal)' }] },
      ],
    }),
  )
  expect(await engine.translate({ ...word, language: 'ru', text: 'привет' }, options)).toMatchObject({
    entry: { meanings: ['hello', 'hi'] },
  })
  library.close()
})
