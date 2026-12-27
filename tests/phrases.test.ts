import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createLibrary } from '../src/library/phrases'

describe('Saved phrases', () => {
  const video = 'kino-watch:1:s1e1'
  const cue = { startMs: 3000, endMs: 4000, text: 'Ready?' }
  let name: string
  let library: ReturnType<typeof createLibrary>

  beforeEach(() => {
    name = crypto.randomUUID()
    library = createLibrary(name)
  })

  afterEach(() => library.close())

  it('keeps the original of an unsupported track without a job that can never finish', async () => {
    const saved = await library.toggle(video, 'de', cue)
    expect(saved).toMatchObject([{ ...cue, language: 'de', translation: null, cancelled: true }])
    expect(await library.retryPhrase(video, cue.startMs, cue.endMs)).toBe(false)
    expect(await library.pending()).toEqual([])
    expect(await library.stats()).toMatchObject({ phrases: 1, queue: 0 })
  })

  it('saves an untranslated phrase and restores the local translation job after reopening', async () => {
    const saved = await library.toggle(video, 'en', cue)
    expect(saved).toEqual([
      { ...cue, videoId: video, language: 'en', translation: null, updatedAt: expect.any(Number) },
    ])
    library.close()
    library = createLibrary(name)
    expect(await library.list(video)).toEqual(saved)
    expect(await library.pending()).toMatchObject([
      { kind: 'phrase', videoId: video, language: 'en', ...cue },
    ])
  })

  it('removes only the selected interval and its job, even when the language or text changed', async () => {
    const elsewhere = 'youtube:1'
    await library.toggle(video, 'en', cue)
    await library.toggle(elsewhere, 'en', cue)
    await library.toggle(video, 'en', { ...cue, endMs: 4100 })
    const remaining = await library.toggle(video, 'ru', { ...cue, text: 'Готов?' })
    expect(remaining).toMatchObject([{ videoId: video, endMs: 4100 }])
    expect(await library.list(elsewhere)).toMatchObject([{ videoId: elsewhere, ...cue }])
    const jobs = await library.pending()
    expect(jobs).toHaveLength(2)
    expect(jobs).toContainEqual(expect.objectContaining({ videoId: elsewhere, ...cue }))
    expect(jobs).toContainEqual(expect.objectContaining({ videoId: video, endMs: 4100 }))
  })

  it('does not save or enqueue phrases with unknown, empty or invalid intervals', async () => {
    for (const endMs of [null, 3000, 2999, Infinity, NaN, 3500.25]) {
      await expect(library.toggle(video, 'en', { ...cue, endMs })).rejects.toThrow(RangeError)
    }
    expect(await library.list(video)).toEqual([])
    expect(await library.pending()).toEqual([])
  })

  it('lists repeated phrases chronologically regardless of save order', async () => {
    await library.toggle(video, 'en', cue)
    const earlier = { ...cue, startMs: 1200, endMs: 2200 }
    const saved = await library.toggle(video, 'en', earlier)
    expect(saved).toMatchObject([earlier, cue])
    expect(await library.list(video)).toEqual(saved)
  })

  it('serializes simultaneous toggles without leaving a stray phrase or job', async () => {
    const other = createLibrary(name)
    try {
      const results = await Promise.all([library.toggle(video, 'en', cue), other.toggle(video, 'en', cue)])
      expect(results.map((rows) => rows.length).sort()).toEqual([0, 1])
      expect(await library.list(video)).toEqual([])
      expect(await other.pending()).toEqual([])
    } finally {
      other.close()
    }
  })

  it('keeps keyed translations across sessions and clears only the cache', async () => {
    const saved = await library.toggle(video, 'en', cue)
    const jobs = await library.pending()
    await library.cache('google:en:ru:hello', 'Привет')
    await library.cache('deepl:en:ru:hello', 'Здравствуйте')
    library.close()
    library = createLibrary(name)
    expect(await library.cached('google:en:ru:hello')).toBe('Привет')
    expect(await library.cached('deepl:en:ru:hello')).toBe('Здравствуйте')
    await library.clearCache()
    expect(await library.cached('google:en:ru:hello')).toBeUndefined()
    expect(await library.list(video)).toEqual(saved)
    expect(await library.pending()).toEqual(jobs)
  })

  it('migrates the v1 queue and completes legacy jobs without losing the source', async () => {
    library.close()
    const old = new Dexie(name)
    old.version(1).stores({
      phrases: '[videoId+startMs+endMs],videoId',
      translationQueue: 'id,createdAt',
    })
    const source = { ...cue, videoId: video, language: 'en' }
    const job = {
      id: JSON.stringify(['phrase', video, cue.startMs, cue.endMs]),
      kind: 'phrase' as const,
      ...source,
      createdAt: 123,
    }
    await old.table('phrases').add({ ...source, translation: null, updatedAt: 123 })
    await old.table('translationQueue').add(job)
    old.close()

    library = createLibrary(name)
    expect(await library.pending()).toEqual([job])
    expect(await library.cached('not cached')).toBeUndefined()
    expect(await library.complete(job, 'Готов?')).toBe(true)
    expect(await library.pending()).toEqual([])
    const saved = await library.list(video)
    expect(saved).toMatchObject([{ ...source, translation: 'Готов?' }])
    expect(saved[0]!.updatedAt).toBeGreaterThan(123)
  })

  it('discards late results after deletion and same-millisecond re-addition', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await library.toggle(video, 'en', cue)
      const old = (await library.pending())[0]!
      await library.toggle(video, 'en', cue)
      expect(await library.complete(old, 'Late')).toBe(false)
      expect(await library.list(video)).toEqual([])
      const saved = await library.toggle(video, 'en', cue)
      const queued = await library.pending()
      expect(await library.complete(old, 'Late')).toBe(false)
      expect(await library.list(video)).toEqual(saved)
      expect(await library.pending()).toEqual(queued)
      expect(await library.complete(queued[0]!, 'Current')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('only accepts the first matching response when workers race', async () => {
    await library.toggle(video, 'en', cue)
    const job = (await library.pending())[0]!
    expect(await library.complete(job, '  ')).toBe(false)
    expect(await library.complete({ ...job, text: 'Changed' }, 'Late')).toBe(false)
    expect(await library.complete({ ...job, createdAt: 0 }, 'Stale')).toBe(false)
    const other = createLibrary(name)
    try {
      const results = await Promise.all([library.complete(job, 'First'), other.complete(job, 'Second')])
      expect(results.filter(Boolean)).toHaveLength(1)
      const saved = await library.list(video)
      expect(saved[0]?.translation).toBe(results[0] ? 'First' : 'Second')
      expect(await library.pending()).toEqual([])
    } finally {
      other.close()
    }
  })

  it('shares the Google character allowance across clients and cache clears', async () => {
    const other = createLibrary(name)
    try {
      expect(await library.reserveGoogle(449_900)).toBe(true)
      const reservations = await Promise.all([library.reserveGoogle(75), other.reserveGoogle(75)])
      expect(reservations.filter(Boolean)).toHaveLength(1)
      await library.clearCache()
      expect(await other.reserveGoogle(25)).toBe(true)
    } finally {
      other.close()
    }
    library.close()
    library = createLibrary(name)
    expect(await library.reserveGoogle(1)).toBe(false)
  })

  it('counts each partially overlapping UTC day until the whole day is outside 31 days', async () => {
    const start = Date.UTC(2026, 0, 1)
    const day = 86_400_000
    expect(await library.reserveGoogle(100_000, start + day - 1)).toBe(true)
    expect(await library.reserveGoogle(350_000, start + day)).toBe(true)
    expect(await library.reserveGoogle(1, start + 32 * day - 1)).toBe(false)
    expect(await library.reserveGoogle(100_001, start + 32 * day)).toBe(false)
    expect(await library.reserveGoogle(100_000, start + 32 * day)).toBe(true)
    expect(await library.reserveGoogle(1, start + 32 * day)).toBe(false)
  })

  it('rejects invalid counts without increasing the available allowance', async () => {
    expect(await library.reserveGoogle(450_000, 0)).toBe(true)
    for (const count of [NaN, -100, 0, 0.1, Infinity]) {
      expect(await library.reserveGoogle(count, 0)).toBe(false)
    }
    expect(await library.reserveGoogle(1, NaN)).toBe(false)
    expect(await library.reserveGoogle(1, 0)).toBe(false)
  })
})
