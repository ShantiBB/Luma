import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import background from '../src/entrypoints/background'
import { createLibrary } from '../src/library/phrases'
import { defaults, type Settings } from '../src/library/settings'
import type { Input, Result } from '../src/translation/model'

const translate = vi.hoisted(() => vi.fn<(input: Input, options: Settings) => Promise<Result>>())
vi.mock('../src/translation/translator', () => ({
  createTranslator: () => ({ translate, invalidate: vi.fn() }),
}))

afterEach(() => {
  vi.unstubAllGlobals()
})

it('resumes words independently of phrases, reports progress and retries only missing translations', async () => {
  const library = createLibrary()
  await library.setMark('en', 'apple', 'learn')
  await library.setMark('en', 'banana', 'learn')
  await library.setMark('en', 'ran', 'known')
  await library.toggle('kino.watch/video', 'en', { text: 'I ran.', startMs: 100, endMs: 500 })
  const sender = { id: 'luma', url: 'https://kino.watch/player', tab: { id: 1 }, documentId: 'player' }
  const onMessage = { addListener: vi.fn() }
  const onChanged = { addListener: vi.fn() }
  const onAlarm = { addListener: vi.fn() }
  const clear = vi.fn()
  const set = vi.fn()
  const options = { ...defaults }
  vi.stubGlobal('chrome', {
    runtime: {
      id: sender.id,
      getURL: (file: string) => 'chrome-extension://luma/' + file,
      onMessage,
      onStartup: { addListener: vi.fn() },
      onInstalled: { addListener: vi.fn() },
    },
    storage: {
      local: { onChanged, set, get: async () => ({ ...options }) },
      session: { set: async () => {} },
    },
    alarms: { onAlarm, create: vi.fn(), clear },
  })
  background.main()
  const send = (msg: object) =>
    new Promise((reply) => onMessage.addListener.mock.calls[0]![0](msg, sender, reply))
  const list = () => send({ type: 'marks:list', language: 'en' })
  for (const type of ['data:stats', 'data:export', 'data:import', 'data:clear']) {
    const reply = vi.fn()
    expect(onMessage.addListener.mock.calls[0]![0]({ type }, sender, reply)).toBeUndefined()
    expect(reply).not.toHaveBeenCalled()
  }
  const local = (text: string): Result => ({ text, provider: 'openRussian', cached: false })
  let release!: () => void
  const firstLookup = new Promise<void>((resolve) => {
    release = resolve
  })
  let recover = false
  translate.mockImplementation(async ({ kind, text }, settings) => {
    if (kind === 'line') return recover ? local('Я бежал.') : { error: 'missing-key' }
    if (text === 'apple' && settings.wordTranslator === 'inherit') {
      await firstLookup
      return { error: 'offline' }
    }
    if (text === 'book' && !recover) return { error: 'temporary' }
    return local({ apple: 'яблоко', run: 'бе́жать', book: 'книга' }[text]!)
  })
  try {
    await send({ type: 'luma:local-ready' })
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(2))
    expect(await list()).toMatchObject({ translating: true })
    // The worker already has a snapshot with banana, but hasn't sent it yet.
    await send({ type: 'marks:set', language: 'en', word: 'banana', status: null })
    release()
    await vi.waitFor(async () => {
      expect(await list()).toMatchObject({
        translating: false,
        words: [{ word: 'apple' }, { word: 'run', translation: 'бежать' }],
      })
    })
    expect(translate).toHaveBeenCalledTimes(3)
    expect(translate.mock.calls.map(([input]) => input.text)).not.toContain('banana')
    expect(clear).not.toHaveBeenCalled()
    expect(await library.pending()).toHaveLength(1)
    options.wordTranslator = 'freedict'
    onChanged.addListener.mock.calls[0]![0]({ wordTranslator: { newValue: 'freedict' } })
    await vi.waitFor(async () => expect(await library.pendingWords()).toEqual([]))
    expect(translate).toHaveBeenCalledTimes(4)
    expect(set).toHaveBeenCalledWith({ wordMarksRevision: expect.any(String) })
    await send({ type: 'marks:set', language: 'en', word: 'books', status: 'learn' })
    await vi.waitFor(() => expect(translate).toHaveBeenCalledTimes(5))
    await vi.waitFor(async () => expect(await list()).toMatchObject({ translating: false }))
    recover = true
    expect(await send({ type: 'marks:retry' })).toEqual({ ok: true })
    await vi.waitFor(async () => expect(await library.pendingWords()).toEqual([]))
    expect(await list()).toMatchObject({
      translating: false,
      words: [{ translation: 'яблоко' }, { translation: 'книга' }, { translation: 'бежать' }],
    })
    expect(await library.pending()).toHaveLength(1)
    onAlarm.addListener.mock.calls[0]![0]({ name: 'luma.pending' })
    await vi.waitFor(async () => expect(await library.pending()).toEqual([]))
    expect(translate).toHaveBeenCalledTimes(7)
    expect(clear).toHaveBeenCalledWith('luma.pending')
    const videoId = 'kino.watch/other'
    await library.toggle(videoId, 'en', { text: 'I ran.', startMs: 120, endMs: 410 })
    await library.setMark('en', 'extra', 'learn')
    await library.clearData({ queue: true })
    expect(await library.pending()).toEqual([])
    await send({ type: 'phrases:retry', videoId, startMs: 120, endMs: 410 })
    await vi.waitFor(async () => expect((await library.list(videoId))[0]?.translation).toBe('Я бежал.'))
    expect(await library.pendingWords()).toEqual([])
    expect(translate).toHaveBeenCalledTimes(8)
  } finally {
    library.close()
  }
})
