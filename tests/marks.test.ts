import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import background from '../src/entrypoints/background'
import {
  deleteExample,
  parseMarkRequest,
  readMarks,
  readSavedWords,
  setMark,
  updateExample,
  wordKey,
} from '../src/library/marks'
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

it('keeps the most recent status of each English lemma when upgrading v3 marks', async () => {
  const name = crypto.randomUUID()
  const old = new Dexie(name)
  old.version(3).stores({ wordMarks: '[language+word]' })
  await old.table('wordMarks').bulkAdd([
    { language: 'en', word: 'ran', status: 'known', updatedAt: 20 },
    { language: 'en', word: 'runs', status: 'learn', updatedAt: 10 },
    { language: 'ru', word: 'ran', status: 'learn', updatedAt: 30 },
  ])
  old.close()
  const library = createLibrary(name)
  try {
    expect(await library.readSavedWords('en')).toMatchObject([
      { word: 'run', status: 'known', examples: [], updatedAt: 20 },
    ])
    expect(await library.readMarks('en', ['ran', 'running', 'run', 'runner'])).toEqual([
      ['ran', 'known'],
      ['running', 'known'],
      ['run', 'known'],
    ])
    expect(await library.readMarks('ru', ['ran', 'run'])).toEqual([['ran', 'learn']])
    const jobs = await library.pendingWords()
    expect(jobs).toEqual([
      { language: 'en', word: 'run' },
      { language: 'ru', word: 'ran' },
    ])
    expect(await library.completeWord(jobs[0]!, '  бе́жать ')).toBe(true)
    expect(await library.readSavedWords('en')).toMatchObject([
      { word: 'run', status: 'known', examples: [], translation: 'бежать' },
    ])
    expect(await library.pendingWords()).toEqual([jobs[1]])
  } finally {
    library.close()
  }
})

const first = {
  videoId: 'kino.watch/episode-one',
  cue: { startMs: 200, endMs: 1400, text: 'I ran.' },
  translation: 'Я побежал.',
}
const second = {
  videoId: 'kino.watch/episode-two',
  cue: { startMs: 1300, endMs: 2000, text: 'Run, run!' },
}

it('fills only missing word translations without overwriting edits or restoring deleted marks', async () => {
  const library = createLibrary(crypto.randomUUID())
  try {
    await library.setMark('en', 'ran', 'learn', { example: first })
    const job = (await library.pendingWords())[0]!
    expect(await library.completeWord(job, '  ')).toBe(false)
    await library.setMark('en', 'running', 'known')
    await library.updateExample('en', 'run', 'save', second, 'бегать')
    expect(await library.completeWord(job, 'бежать')).toBe(false)
    expect(await library.readSavedWords('en')).toMatchObject([
      { word: 'run', translation: 'бегать', status: 'known', examples: [first, second] },
    ])
    await library.setMark('en', 'run', null)
    expect(await library.completeWord(job, 'бежать')).toBe(false)
    expect(await library.readSavedWords('en')).toEqual([])
    expect(await library.pendingWords()).toEqual([])
  } finally {
    library.close()
  }
})

it('saves only the initial context automatically and keeps saved phrases independent', async () => {
  const library = createLibrary(crypto.randomUUID())
  try {
    await library.setMark('en', 'ran', 'learn', { example: first, translation: 'бежать' })
    await library.setMark('en', 'run', 'known', { example: second })
    expect(await library.readSavedWords('en')).toMatchObject([
      { word: 'run', status: 'known', translation: 'бежать', examples: [first] },
    ])
    expect(await library.list(first.videoId)).toEqual([])
    expect(await library.pending()).toEqual([])
    await library.toggle(first.videoId, 'en', first.cue)
    const duplicate = { ...second, cue: { ...second.cue, text: '  i \n RAN…! ' } }
    expect(await library.updateExample('en', 'runs', 'save', duplicate)).toEqual({
      saved: true,
      changed: false,
    })
    await library.updateExample('en', 'ran', 'delete', duplicate)
    await Promise.all([
      library.updateExample('en', 'running', 'save', second),
      library.updateExample('en', 'run', 'save', second),
      library.setMark('en', 'run', 'learn'),
    ])
    expect(await library.readSavedWords('en')).toMatchObject([
      { status: 'learn', examples: [first, second] },
    ])
    await library.updateExample('en', 'run', 'delete', first)
    expect(await library.readSavedWords('en')).toMatchObject([{ examples: [second] }])
    const distinct = { ...second, cue: { ...second.cue, text: 'run run!' } }
    await library.updateExample('en', 'run', 'save', distinct)
    expect(await library.readSavedWords('en')).toMatchObject([{ examples: [second, distinct] }])
    await library.setMark('en', 'running', null)
    expect(await library.readSavedWords('en')).toEqual([])
    expect(await library.list(first.videoId)).toHaveLength(1)
  } finally {
    library.close()
  }
})

it('fills only missing values from late lookups without adding examples or reviving deleted words', async () => {
  const library = createLibrary(crypto.randomUUID())
  try {
    await library.setMark('en', 'ran', 'learn', { example: { videoId: first.videoId, cue: first.cue } })
    await library.updateExample('en', 'ran', 'sync', first, 'бежать')
    await library.updateExample('en', 'ran', 'sync', { ...first, translation: 'другое' }, 'другое')
    await library.updateExample('en', 'ran', 'sync', second, 'другое')
    expect(await library.readSavedWords('en')).toMatchObject([{ translation: 'бежать', examples: [first] }])
    await library.updateExample('en', 'ran', 'delete', first)
    expect(await library.readSavedWords('en')).toMatchObject([
      { status: 'learn', translation: 'бежать', examples: [] },
    ])
    await library.setMark('en', 'ran', null)
    await library.updateExample('en', 'ran', 'sync', first, 'бежать')
    expect(await library.readSavedWords('en')).toEqual([])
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
    { ...write, translation: 1 },
    { ...write, example: { ...first, videoId: 'unknown' } },
    { ...write, example: { ...first, translation: [] } },
    { ...write, example: { ...first, cue: { ...first.cue, endMs: 10 } } },
    { ...write, example: { ...first, cue: { ...first.cue, text: '   ' } } },
    { ...write, type: 'marks:example', action: 'save' },
    { ...write, type: 'marks:example', action: 'unknown', example: first },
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
  await setMark('en-US', 'Ran', 'known', { example: first, translation: 'бе́жать' })
  sendMessage.mockClear()
  expect(await readMarks('eng', ['Run', 'absent', 'run'])).toEqual(new Map([['run', 'known']]))
  expect(sendMessage).toHaveBeenCalledTimes(1)
  expect(await updateExample('eng', 'running', 'sync', first)).toBe(true)
  expect(await updateExample('eng', 'run', 'save', second)).toBe(true)
  expect(await updateExample('eng', 'run', 'save', second)).toBe(true)
  await deleteExample('eng', 'ran', first.videoId, first.cue)
  expect((await readSavedWords('eng')).words).toMatchObject([
    { word: 'run', translation: 'бежать', status: 'known', examples: [second] },
  ])
  await setMark('eng', 'Run', null)
  expect(await readMarks('en', ['ran'])).toEqual(new Map())
  await expect(setMark('eng', 'two words', 'known')).rejects.toThrow('library-unavailable')
  sender.url = 'https://other.invalid'
  await expect(setMark('eng', 'Friend', 'known')).rejects.toThrow('library-unavailable')
  expect(set.mock.calls).toEqual([
    [{ wordMarksRevision: expect.any(String) }],
    [{ wordMarksRevision: expect.any(String) }],
    [{ wordMarksRevision: expect.any(String) }],
    [{ wordMarksRevision: expect.any(String) }],
  ])
  expect(new Set(set.mock.calls.map(([change]) => change.wordMarksRevision)).size).toBe(4)
})
