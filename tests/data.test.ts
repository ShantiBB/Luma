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
})
