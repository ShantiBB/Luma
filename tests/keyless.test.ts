import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { createLibrary } from '../src/library/phrases'
import { defaults } from '../src/library/settings'
import { createChromeTranslator } from '../src/translation/chrome'
import type { LocalTranslate } from '../src/translation/model'
import { createTranslator } from '../src/translation/translator'
import { usePackagedDictionaries } from './fixtures/dictionaries'

const en = { source: 'en', target: 'ru' } as const
const ru = { source: 'ru', target: 'en' } as const
const input = { text: 'Good morning!', language: 'eng', kind: 'line' } as const
const optedIn = { ...defaults, myMemoryFallback: true }

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup() {
  const library = createLibrary(crypto.randomUUID())
  const vault = {
    status: vi.fn(async () => ({ configured: false })),
    get: vi.fn(async () => undefined),
  }
  const local = vi.fn<LocalTranslate>().mockResolvedValue({ error: 'chrome-unavailable' })
  const http = vi.fn<typeof fetch>()
  const engine = createTranslator(library, vault, http)
  return { engine, http, vault, local, library }
}

it('keeps keyed fallback consent separate and prefers recovered Chrome to cached MyMemory', async () => {
  const { engine, http, local, library, vault } = setup()
  expect(await engine.translate(input, { ...defaults, autoFallback: true }, local)).toEqual({
    error: 'chrome-unavailable',
  })
  expect(http).not.toHaveBeenCalled()
  http.mockResolvedValueOnce(
    Response.json({
      responseStatus: 200,
      responseData: { translatedText: 'Онлайн' },
    }),
  )
  const online = await engine.translate(input, optedIn, local)
  expect(online).toEqual({ text: 'Онлайн', provider: 'mymemory', cached: false, primaryError: 'chrome-unavailable' })
  expect(await engine.translate(input, optedIn, local)).toEqual({ ...online, cached: true })
  expect(await engine.translate(input, defaults, local)).toEqual({ error: 'chrome-unavailable' })
  local.mockResolvedValueOnce({ text: 'Локально' })
  const offline = await engine.translate(input, optedIn, local)
  expect(offline).toEqual({ text: 'Локально', provider: 'chrome', cached: false })
  expect(await engine.translate(input, defaults, local)).toEqual({ ...offline, cached: true })
  expect(http).toHaveBeenCalledTimes(1)
  expect(vault.get).not.toHaveBeenCalled()
  library.close()
})

it('does not send text away while waiting for a click, a language pack or a player', async () => {
  const { engine, http, local, library } = setup()
  for (const error of ['activation', 'preparing', 'no-page'] as const) {
    local.mockResolvedValueOnce({ error })
    expect(await engine.translate(input, optedIn, local)).toEqual({ error })
  }
  expect(await engine.translate(input, optedIn)).toEqual({ error: 'no-page' })
  expect(http).not.toHaveBeenCalled()
  library.close()
})

it('keeps MyMemory for lines, bypassing legacy word settings, old cache and inherited fallback', async () => {
  usePackagedDictionaries()
  const { engine, http, local, library } = setup()
  const word = { ...input, kind: 'word', text: 'LumaTest' } as const
  await library.cache(JSON.stringify(['mymemory', 'en', 'ru', 'word', word.text]), 'wrong')
  const primary = { ...defaults, translator: 'mymemory' } as const
  local.mockResolvedValue({ text: 'ЛумаТест' })
  for (const settings of [primary, { ...defaults, wordTranslator: 'mymemory' } as const]) {
    expect(await engine.translate(word, settings, local)).toMatchObject({
      provider: 'chrome',
      text: 'ЛумаТест',
    })
  }
  local.mockResolvedValue({ error: 'chrome-unavailable' })
  expect(await engine.translate({ ...word, text: 'LumaChrome' }, optedIn, local)).toEqual({
    error: 'chrome-unavailable',
  })
  expect(local).toHaveBeenCalledTimes(2)
  expect(http).not.toHaveBeenCalled()
  http.mockResolvedValueOnce(
    Response.json({ responseStatus: 200, responseData: { translatedText: 'ЛумаТест' } }),
  )
  expect(await engine.translate({ ...word, kind: 'line' }, primary, local)).toMatchObject({
    provider: 'mymemory',
    text: 'ЛумаТест',
  })
  library.close()
})

it('keeps the selected cloud provider when only another provider has a saved key', async () => {
  const { engine, http, local, library, vault } = setup()
  vault.status.mockResolvedValue({ configured: true })
  expect(await engine.translate(input, optedIn, local)).toEqual({ error: 'missing-key' })
  expect(local).not.toHaveBeenCalled()
  expect(http).not.toHaveBeenCalled()
  library.close()
})

it('cancels a pending local request before it can fall back after opt-out', async () => {
  const { engine, http, local, library } = setup()
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<{ error: 'temporary' }>()
  local.mockImplementation(async () => {
    started.resolve()
    return finish.promise
  })
  const pending = engine.translate(input, optedIn, local)
  await started.promise
  await engine.invalidate()
  finish.resolve({ error: 'temporary' })
  expect(await pending).toEqual({ error: 'disabled' })
  expect(http).not.toHaveBeenCalled()
  library.close()
})

it('applies the MyMemory quota across lookups without blocking Chrome or caching the warning', async () => {
  const { engine, http, local, library } = setup()
  http.mockResolvedValueOnce(Response.json({ responseStatus: 429, quotaFinished: true }))
  expect(await engine.translate(input, optedIn, local)).toEqual({ error: 'quota' })
  expect(await engine.translate({ ...input, text: 'Second' }, optedIn, local)).toEqual({ error: 'quota' })
  local.mockResolvedValue({ text: 'Доброе утро!' })
  expect(await engine.translate(input, optedIn, local)).toMatchObject({ provider: 'chrome' })
  expect(http).toHaveBeenCalledTimes(1)
  library.close()
})

it('reuses one Chrome session per direction and releases both when disabled', async () => {
  const destroy = vi.fn()
  const create = vi.fn(async () => ({ translate: async (text: string) => ' ' + text + '! ', destroy }))
  vi.stubGlobal('Translator', { availability: async () => 'available', create })
  const local = createChromeTranslator(vi.fn())
  expect(await Promise.all([local.translate('A', en), local.translate('B', en)])).toEqual([
    { text: 'A!' },
    { text: 'B!' },
  ])
  await local.translate('В', ru)
  expect(create).toHaveBeenCalledTimes(2)
  expect(create).toHaveBeenLastCalledWith(
    expect.objectContaining({ sourceLanguage: 'ru', targetLanguage: 'en' }),
  )
  local.dispose()
  expect(await local.translate('C', en)).toEqual({ error: 'no-page' })
  expect(destroy).toHaveBeenCalledTimes(2)
})

it('recovers after activation and reuses a slow model download across requests', async () => {
  vi.useFakeTimers()
  const ready = vi.fn()
  const pack = Promise.withResolvers<{ translate: () => Promise<string>; destroy: () => void }>()
  const create = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('Click', 'NotAllowedError'))
    .mockReturnValueOnce(pack.promise)
  vi.stubGlobal('Translator', { availability: async () => 'downloadable', create })
  const local = createChromeTranslator(ready)
  expect(await local.translate('A', en)).toEqual({ error: 'activation' })
  const pending = local.translate('B', en)
  await vi.advanceTimersByTimeAsync(1000)
  expect(await pending).toEqual({ error: 'preparing' })
  expect(await local.translate('C', en)).toEqual({ error: 'preparing' })
  expect(ready).not.toHaveBeenCalled()
  pack.resolve({ translate: async () => 'Готово', destroy: vi.fn() })
  await vi.advanceTimersByTimeAsync(1)
  expect(ready).toHaveBeenCalledTimes(1)
  expect(await local.translate('C', en)).toEqual({ text: 'Готово' })
  expect(create).toHaveBeenCalledTimes(2)
  local.dispose()
})
