import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import { dataHandler } from '../src/library/management'
import { createLibrary } from '../src/library/phrases'
import { defaults } from '../src/library/settings'

afterEach(() => vi.unstubAllGlobals())

it('clears only the cache without starting background jobs or invalidating the library', async () => {
  const library = createLibrary(crypto.randomUUID())
  const set = vi.fn(async (_value: object) => {})
  const resume = vi.fn()
  vi.stubGlobal('chrome', { storage: { local: { set } } })
  const send = dataHandler({
    library, vault: { clear: async () => {} }, resume, getSettings: async () => defaults,
    invalidate: async () => {},
  })
  try {
    await library.setMark('en', 'run', 'learn')
    await library.toggle('kino.watch/video', 'en', { text: 'Ready?', startMs: 1, endMs: 1000 })
    const result = await send({ type: 'data:clear', selection: { cache: true }, confirmed: true })
    expect(result).toMatchObject({ stats: { words: 1, phrases: 1, queue: 2 } })
    expect(resume).not.toHaveBeenCalled()
    expect(set).toHaveBeenCalledWith({ translationRevision: expect.any(String) })
  } finally {
    library.close()
  }
})

it('protects the vault and settings during restore and partial cleanup', async () => {
  const library = createLibrary(crypto.randomUUID())
  const clear = vi.fn(async () => {})
  const set = vi.fn(async (_value: object) => {})
  const resume = vi.fn()
  vi.stubGlobal('chrome', { storage: { local: { set } } })
  const send = dataHandler({
    library, vault: { clear }, resume, getSettings: async () => ({ ...defaults, uiLanguage: 'ru' }),
    invalidate: async () => {},
  })
  try {
    await library.setMark('en', 'run', 'learn')
    const result = await send({ type: 'data:export' })
    if (!('json' in result) || !result.json) throw new Error('Missing export')
    const saved = { type: 'data:import', mode: 'replace', settings: false, confirmed: false, json: result.json } as const
    expect(await send(saved)).toHaveProperty('error')
    expect(await send({ type: 'data:clear', selection: { keys: true }, confirmed: false })).toHaveProperty('error')
    expect(set).not.toHaveBeenCalled()
    expect(resume).not.toHaveBeenCalled()
    const cleanup = { type: 'data:clear', confirmed: true, selection: { words: true } } as const
    expect(await send(cleanup)).toMatchObject({ stats: { words: 0 } })
    expect(await send({ ...saved, confirmed: true })).toMatchObject({ stats: { words: 1 } })
    expect(set.mock.calls.every(([patch]) => !('uiLanguage' in patch))).toBe(true)
    await send({ ...saved, mode: 'merge', settings: true })
    expect(set).toHaveBeenCalledWith(expect.objectContaining({ uiLanguage: 'ru' }))
    expect(clear).not.toHaveBeenCalled()
    await send({ ...cleanup, selection: { keys: true } })
    expect(clear).toHaveBeenCalledTimes(1)
    expect(await send({ type: 'data:stats' })).toMatchObject({ stats: { words: 1 } })
  } finally {
    library.close()
  }
})
