import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import background from '../src/entrypoints/background'
import { parseMarkRequest, readMarks, setMark, wordKey } from '../src/library/marks'
import { createLibrary } from '../src/library/phrases'

afterEach(() => {
  vi.unstubAllGlobals()
})

it('matches normalized forms without merging different words', () => {
  expect(wordKey('DON’T')).toBe("don't")
  expect(wordKey('DONʼT')).toBe("don't")
  expect(wordKey('CAFE\u0301')).toBe('café')
  expect(wordKey('Е\u0308лка')).toBe('ёлка')
  expect(wordKey('ran')).not.toBe(wordKey('run'))
})

it('persists marks per language without saving phrases, queueing translations or changing the cache', async () => {
  const name = crypto.randomUUID()
  const writer = createLibrary(name)
  await writer.cache('existing', 'cached')
  await writer.setMark('en', 'run', 'learn')
  await writer.setMark('en', 'run', 'known')
  await writer.setMark('ru', 'run', 'learn')
  writer.close()
  const reader = createLibrary(name)
  try {
    expect(await reader.readMarks('en', ['run', 'missing'])).toEqual([['run', 'known']])
    await reader.setMark('en', 'run', null)
    expect(await reader.readMarks('en', ['run'])).toEqual([])
    expect(await reader.readMarks('ru', ['run'])).toEqual([['run', 'learn']])
    expect(await reader.list('any')).toEqual([])
    expect(await reader.pending()).toEqual([])
    expect(await reader.cached('existing')).toBe('cached')
  } finally {
    reader.close()
  }
})

it('upgrades a v2 library without modifying existing phrases, pending jobs or translations', async () => {
  const name = crypto.randomUUID()
  const old = new Dexie(name)
  old.version(2).stores({
    phrases: '[videoId+startMs+endMs],videoId',
    translationQueue: 'id,createdAt,[kind+videoId+startMs+endMs]',
    translationCache: 'key',
    googleUsage: 'day',
  })
  const source = { videoId: 'film', startMs: 100, endMs: 500, text: 'Run!', language: 'en' }
  const phrase = { ...source, translation: null, updatedAt: 1 }
  const job = { ...source, id: 'existing', kind: 'phrase', createdAt: 1 }
  await old.table('phrases').add(phrase)
  await old.table('translationQueue').add(job)
  await old.table('translationCache').add({ key: 'run', value: 'бежать' })
  old.close()

  const library = createLibrary(name)
  try {
    await library.setMark('en', 'run', 'learn')
    expect(await library.readMarks('en', ['run'])).toEqual([['run', 'learn']])
    expect(await library.list('film')).toEqual([phrase])
    expect(await library.pending()).toEqual([job])
    expect(await library.cached('run')).toBe('бежать')
  } finally {
    library.close()
  }
})

it('normalizes and deduplicates per-cue reads and rejects malformed marks', () => {
  const write = { type: 'marks:set', language: 'eng', word: 'DON’T', status: 'learn' }
  expect(parseMarkRequest(write)).toEqual({ ...write, language: 'en', word: "don't" })
  const read = { type: 'marks:read', language: 'ru-RU', words: ['Слово', 'слово', 'слова'] }
  expect(parseMarkRequest(read)).toEqual({ ...read, language: 'ru', words: ['слово', 'слова'] })
  for (const bad of [
    null,
    {},
    { ...write, status: 'invalid' },
    { ...write, word: 'two words' },
    { ...write, language: 'fr' },
    { ...write, word: '' },
    { ...write, word: 'a'.repeat(257) },
    { ...read, words: [1] },
    { ...read, words: Array(20000).fill('a') },
    { ...read, words: Array(65).fill('a'.repeat(256)) },
  ]) {
    expect(parseMarkRequest(bad)).toBeUndefined()
  }
})

it('sends one batch per cue and broadcasts only a revision after each successful write', async () => {
  const sender = { id: 'luma', url: 'https://kino.watch/player', tab: {} }
  const addListener = vi.fn()
  const unused = { addListener: vi.fn() }
  const set = vi.fn()
  const sendMessage = vi.fn(
    (message: unknown) =>
      new Promise((reply) => {
        const handle = addListener.mock.calls[0]?.[0]
        if (!handle) throw new Error('Missing extension message listener')
        if (!handle(message, sender, reply)) reply(undefined)
      }),
  )
  vi.stubGlobal('chrome', {
    runtime: {
      id: sender.id,
      getURL: (file: string) => 'chrome-extension://luma/' + file,
      onMessage: { addListener },
      onStartup: unused,
      onInstalled: unused,
      sendMessage,
    },
    storage: { local: { onChanged: unused, set }, session: {} },
    alarms: { onAlarm: unused },
  })
  background.main()
  await setMark('en-US', 'Friend', 'known')
  sendMessage.mockClear()
  expect(await readMarks('eng', ['Friend', 'absent', 'friend'])).toEqual(new Map([['friend', 'known']]))
  expect(sendMessage).toHaveBeenCalledTimes(1)
  await setMark('eng', 'Friend', null)
  expect(await readMarks('en', ['friend'])).toEqual(new Map())
  await expect(setMark('eng', 'two words', 'known')).rejects.toThrow('library-unavailable')
  sender.url = 'https://other.invalid'
  await expect(setMark('eng', 'Friend', 'known')).rejects.toThrow('library-unavailable')
  expect(set.mock.calls).toEqual([
    [{ wordMarksRevision: expect.any(String) }],
    [{ wordMarksRevision: expect.any(String) }],
  ])
  expect(new Set(set.mock.calls.map(([change]) => change.wordMarksRevision)).size).toBe(2)
})
