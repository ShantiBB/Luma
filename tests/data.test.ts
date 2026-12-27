import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLibrary } from '../src/library/phrases'

describe('Saved translation jobs', () => {
  const video = 'kino.watch/video'
  const cue = { startMs: 100, endMs: 500, text: 'I ran.' }
  let name: string
  let library: ReturnType<typeof createLibrary>

  beforeEach(() => {
    name = crypto.randomUUID()
    library = createLibrary(name)
  })

  afterEach(() => {
    library.close()
    vi.useRealTimers()
  })

  it('rechecks each queued item even when an earlier snapshot has both words and phrases', async () => {
    await library.setMark('en', 'apple', 'learn')
    await library.setMark('en', 'book', 'learn')
    await library.toggle(video, 'en', cue)
    await library.toggle(video + '2', 'en', cue)
    const words = await library.pendingWords()
    const phrases = await library.pending()
    const other = createLibrary(name)
    try {
      await other.setMark('en', words[1]!.word, null)
      await other.toggle(phrases[1]!.videoId, 'en', cue)
      expect(await Promise.all(words.map(library.isPending))).toEqual([true, false])
      expect(await Promise.all(phrases.map(library.isPending))).toEqual([true, false])
    } finally {
      other.close()
    }
  })

  it('discards a late response after a word is deleted and saved again in the same millisecond', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    await library.setMark('en', 'ran', 'learn')
    const [old] = await library.pendingWords()
    await library.setMark('en', 'run', null)
    await library.setMark('en', 'running', 'known')
    expect(await library.completeWord(old!, 'Late')).toBe(false)
    const [current] = await library.pendingWords()
    expect(await library.completeWord(current!, 'Current')).toBe(true)
  })

  it('cancels individual jobs and issues fresh ones only on explicit retry', async () => {
    await library.setMark('en', 'ran', 'learn')
    await library.toggle(video, 'en', cue)
    const [word] = await library.pendingWords()
    const [phrase] = await library.pending()
    expect(await library.cancel(word!)).toBe(true)
    expect(await library.cancel(phrase!)).toBe(true)
    await library.setMark('en', 'running', 'known')
    await library.updateExample('en', 'run', 'sync', { videoId: video, cue }, 'Late')
    library.close()
    library = createLibrary(name)
    expect(await library.pendingWords()).toEqual([])
    expect(await library.pending()).toEqual([])
    expect(await library.readSavedWords('en')).toMatchObject([{ cancelled: true, status: 'known' }])
    expect(await library.list(video)).toMatchObject([{ cancelled: true, translation: null }])
    expect(await library.retryWord('en', 'ran')).toBe(true)
    expect(await library.pending()).toEqual([])
    expect(await library.retryPhrase(video, cue.startMs, cue.endMs)).toBe(true)
    expect(await library.completeWord(word!, 'Late')).toBe(false)
    expect(await library.complete(phrase!, 'Late')).toBe(false)
    expect(await library.completeWord((await library.pendingWords())[0]!, 'бежать')).toBe(true)
    expect(await library.complete((await library.pending())[0]!, 'Я бежал.')).toBe(true)
    expect(await library.retryWord('en', 'run')).toBe(false)
    expect(await library.retryPhrase(video, cue.startMs, cue.endMs)).toBe(false)
  })

  it('counts all videos, estimates serialized UTF-8 bytes and clears categories independently', async () => {
    await library.setMark('en', 'ran', 'learn', { example: { videoId: video, cue } })
    await library.setMark('ru', 'кот', 'known', { translation: 'cat' })
    await library.toggle(video, 'en', cue)
    await library.toggle(video + '2', 'en', cue)
    await library.cache('A', 'я')
    const stats = await library.stats()
    expect(stats).toMatchObject({ words: 2, phrases: 2, queue: 3, cacheBytes: 24 })
    expect(stats.dictionaryBytes).toBeGreaterThan(0)
    await library.clearData({ cache: true })
    expect(await library.stats()).toEqual({ ...stats, cacheBytes: 0 })
    await library.clearData({ phrases: true })
    expect(await library.stats()).toMatchObject({ words: 2, phrases: 0, queue: 1 })
    await library.toggle(video, 'en', cue)
    await library.clearData({ words: true })
    expect(await library.stats()).toMatchObject({ words: 0, phrases: 1, queue: 1 })
    await library.clearData({ phrases: true })
    expect(await library.stats()).toEqual({
      words: 0, phrases: 0, queue: 0, dictionaryBytes: 0, cacheBytes: 0,
    })
  })

  it('clears the queue across restarts without losing translations or cancelling unrelated retries', async () => {
    await library.setMark('en', 'run', 'learn', { example: { videoId: video, cue } })
    await library.setMark('ru', 'кот', 'known')
    await library.setMark('en', 'book', 'known', { translation: 'книга' })
    await library.toggle(video, 'en', cue)
    await library.complete((await library.pending())[0]!, 'Я бежал.')
    await library.toggle(video + '2', 'en', cue)
    const [old] = await library.pendingWords()
    await library.clearData({ queue: true })
    library.close()
    library = createLibrary(name)
    expect(await library.stats()).toMatchObject({ words: 3, phrases: 2, queue: 0 })
    expect(await library.readSavedWords('en')).toMatchObject([
      { word: 'book', translation: 'книга' },
      { word: 'run', examples: [{ videoId: video, cue }], cancelled: true },
    ])
    expect(await library.list(video)).toMatchObject([{ translation: 'Я бежал.' }])
    expect(await library.list(video + '2')).toMatchObject([{ translation: null, cancelled: true }])
    expect(await library.retryWords()).toBe(2)
    expect(await library.isPending(old!)).toBe(false)
    expect(await library.pendingWords()).toHaveLength(2)
    expect(await library.pending()).toEqual([])
  })
})
