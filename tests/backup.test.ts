import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MAX_BACKUP_BYTES, validateBackup } from '../src/library/backup'
import { createLibrary } from '../src/library/phrases'
import { defaults, playerDefaults } from '../src/library/settings'

describe('Luma backup', () => {
  const video = 'kino.watch/video'
  const another = 'youtube.com/ABCdefg1234'
  const cue = { startMs: 200, endMs: 500, text: 'I ran.' }
  const example = { videoId: video, cue, translation: 'Я бежал.' }
  let source: ReturnType<typeof createLibrary>
  let target: ReturnType<typeof createLibrary>

  beforeEach(() => {
    source = createLibrary(crypto.randomUUID())
    target = createLibrary(crypto.randomUUID())
  })

  afterEach(() => {
    source.close()
    target.close()
    vi.useRealTimers()
  })

  it('exports only portable fields from all videos, even when stored objects have extra fields', async () => {
    const unsafe = {
      ...example,
      key: 'secret-example',
      cue: { ...cue, token: 'secret-cue' },
    }
    await source.setMark('en', 'ran', 'known', { example: unsafe, translation: 'бежать' })
    await source.setMark('ru', 'книга', 'learn')
    await source.toggle(video, 'en', cue)
    await source.complete((await source.pending())[0]!, 'Я бежал.')
    await source.toggle(another, 'en', cue)
    await source.cache('secret-cache', 'cached-only')
    const settings = { ...defaults, uiLanguage: 'ru' as const, keys: 'secret-key', translationRevision: 'secret-revision' }
    const file = await source.exportBackup(settings)
    expect(file).not.toMatch(/secret|cached-only|jobId|translationRevision/)
    expect(JSON.parse(file)).toMatchObject({
      version: 2,
      words: [
        { language: 'en', word: 'run', form: 'ran', status: 'known', examples: [example], translation: 'бежать' },
        { language: 'ru', word: 'книга', status: 'learn' },
      ],
      phrases: [
        { ...cue, videoId: video, translation: 'Я бежал.' },
        { ...cue, videoId: another, translation: null },
      ],
      settings: { uiLanguage: 'ru' },
    })
    expect(JSON.parse(file).queue).toHaveLength(2)
  })

  it('replaces the full library and recreates only active jobs with fresh identities', async () => {
    await source.setMark('en', 'ran', 'learn', { example })
    await source.toggle(video, 'en', cue)
    await source.clearData({ queue: true })
    await source.setMark('ru', 'книга', 'known')
    await source.toggle(another, 'en', cue)
    await target.setMark('en', 'extra', 'learn')
    await target.setMark('ru', 'книга', 'learn')
    await target.toggle(video + '2', 'en', cue)
    await target.toggle(another, 'en', cue)
    await target.cache('hello', 'Привет')
    const oldWords = await target.pendingWords()
    const oldPhrases = await target.pending()
    const file = await source.exportBackup(defaults)
    await target.importBackup(file, 'replace')
    expect(await target.exportBackup(defaults)).toBe(file)
    expect(await target.cached('hello')).toBe('Привет')
    expect(await target.pendingWords()).toMatchObject([{ language: 'ru', word: 'книга' }])
    expect(await target.pending()).toMatchObject([{ videoId: another, ...cue }])
    for (const job of oldWords) expect(await target.completeWord(job, 'Late')).toBe(false)
    for (const job of oldPhrases) expect(await target.complete(job, 'Late')).toBe(false)
    expect(await target.completeWord((await target.pendingWords())[0]!, 'book')).toBe(true)
    expect(await target.complete((await target.pending())[0]!, 'Я бежал.')).toBe(true)
  })

  it('merges by edit date, deduplicates examples independently and leaves unrelated jobs intact', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100)
    await target.setMark('en', 'ran', 'learn', { example })
    await target.setMark('ru', 'кот', 'known')
    await target.toggle(video, 'en', cue)
    await target.toggle(another, 'en', cue)
    await source.setMark('en', 'book', 'learn')
    await source.toggle(another, 'en', cue)
    vi.setSystemTime(200)
    const duplicate = { videoId: another, cue: { ...cue, text: ' i  RAN… ' }, translation: 'Я побежал.' }
    const unique = { videoId: video, cue: { ...cue, text: 'Run!' } }
    await source.setMark('en', 'running', 'known', { example: duplicate, translation: 'бежать' })
    await source.updateExample('en', 'run', 'save', unique)
    await source.toggle(video, 'en', cue)
    await source.complete((await source.pending()).find((job) => job.videoId === video)!, 'Я побежал.')
    await source.setMark('ru', 'книга', 'learn')
    vi.setSystemTime(300)
    await target.setMark('en', 'run', 'learn', { translation: 'бегать' })
    await target.setMark('en', 'book', 'known', { translation: 'книга' })
    await target.complete((await target.pending()).find((job) => job.videoId === another)!, 'Local')
    const [existing] = await target.pendingWords()
    const file = await source.exportBackup(defaults)
    await target.importBackup(file)
    expect(await target.isPending(existing!)).toBe(true)
    expect(await target.readSavedWords('en')).toMatchObject([
      { word: 'book', status: 'known', translation: 'книга' },
      { word: 'run', status: 'learn', translation: 'бегать', examples: [duplicate, unique] },
    ])
    expect(await target.pendingWords()).toMatchObject([{ word: 'книга' }, { word: 'кот' }])
    expect(await target.pending()).toEqual([])
    expect(await target.list(video)).toMatchObject([{ translation: 'Я побежал.' }])
    expect(await target.list(another)).toMatchObject([{ translation: 'Local' }])
    const merged = await target.exportBackup(defaults)
    await target.importBackup(file)
    expect(await target.exportBackup(defaults)).toBe(merged)
  })

  it('uses the newer incoming status and cancellation while preserving older, distinct examples', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(100)
    await target.setMark('en', 'ran', 'learn', { example })
    await target.toggle(video, 'en', cue)
    vi.setSystemTime(200)
    const distinct = { videoId: another, cue: { ...cue, text: 'Run!' } }
    await source.setMark('en', 'run', 'known', { example: distinct })
    await source.toggle(video, 'en', cue)
    await source.clearData({ queue: true })
    await target.importBackup(await source.exportBackup(defaults))
    expect(await target.readSavedWords('en')).toMatchObject([
      { word: 'run', status: 'known', cancelled: true, examples: [example, distinct] },
    ])
    expect(await target.list(video)).toMatchObject([{ ...cue, cancelled: true }])
    expect((await target.stats()).queue).toBe(0)
  })

  it('imports settings only on request and rolls back replacement if the settings write fails', async () => {
    await source.setMark('en', 'apple', 'known')
    await target.setMark('en', 'book', 'learn')
    await target.toggle(video, 'en', cue)
    const original = await target.exportBackup(defaults)
    const file = await source.exportBackup({ ...defaults, uiTheme: 'light', 'youtube.com': false })
    const fail = async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      throw new Error('storage')
    }
    await expect(target.importBackup(file, 'replace', fail)).rejects.toThrow('storage')
    expect(await target.exportBackup(defaults)).toBe(original)
    const save = vi.fn(async () => {})
    await target.importBackup(file, 'merge', save)
    expect(save).toHaveBeenCalledWith(expect.objectContaining({
      uiTheme: 'light', 'youtube.com': false,
      profiles: { 'kino.watch': playerDefaults, 'youtube.com': playerDefaults },
    }))
    expect(save).toHaveBeenCalledWith(JSON.parse(file).settings)
  })

  it('keeps edits and queue cancellations exportable at the maximum valid date', async () => {
    await source.setMark('en', 'run', 'learn', { example })
    await source.toggle(video, 'en', cue)
    const data = JSON.parse(await source.exportBackup(defaults))
    data.words[0].updatedAt = 8.64e15
    data.phrases[0].updatedAt = 8.64e15
    await target.importBackup(JSON.stringify(data))
    await target.setMark('en', 'run', 'known')
    await target.clearData({ queue: true })
    const file = await target.exportBackup(defaults)
    await source.importBackup(file, 'replace')
    expect(await source.readSavedWords('en')).toMatchObject([{ status: 'known', cancelled: true }])
    expect(await source.list(video)).toMatchObject([{ cancelled: true }])
    expect((await source.stats()).queue).toBe(0)
  })

  it('rejects invalid files, settings and queue links before changing any local data', async () => {
    await source.setMark('en', 'ran', 'learn', { example })
    await source.toggle(another, 'en', cue)
    await target.setMark('ru', 'кот', 'known')
    const previous = await target.exportBackup(defaults)
    const file = await source.exportBackup(defaults)
    const data = JSON.parse(file)
    const [word] = data.words
    const [phrase] = data.phrases
    const [wordJob, phraseJob] = data.queue
    const save = vi.fn(async () => {})
    expect(() => validateBackup(file)).not.toThrow()
    expect(() => validateBackup('x'.repeat(MAX_BACKUP_BYTES + 1))).toThrow('backup-too-large')
    expect(() => validateBackup(JSON.stringify({ ...data, version: 3 }))).toThrow('unsupported-backup-version')
    const profiles = data.settings.profiles
    for (const patch of [
      { format: 'other' },
      { settings: { ...data.settings, apiKey: 'key' } },
      { settings: { ...data.settings, translator: 'other' } },
      { settings: { ...data.settings, subtitleSize: -1 } },
      { settings: { ...data.settings, subtitleSize: 25 } },
      { settings: { profiles: { ...profiles, 'other.com': {} } } },
      { settings: { profiles: { 'kino.watch': {}, 'unknown': {} } } },
      { settings: { profiles: { ...profiles, 'kino.watch': { enabled: true } } } },
      { settings: { profiles: { ...profiles, 'youtube.com': { subtitleSize: -1 } } } },
      { settings: { profiles: { ...profiles, 'youtube.com': { ['__proto__']: {} } } } },
      { settings: { profiles: { ...profiles, 'kino.watch': { apiKey: 'key' } } } },
      { version: 1, settings: { profiles } },
      { settings: { ...data.settings, enabled: 'false' } },
      { settings: { ...data.settings, microsoftRegion: { key: 'secret' } } },
      { settings: { ...data.settings, ['__proto__']: {} } },
      { words: [word, word] },
      { words: [{ ...word, language: 'eng' }] },
      { words: [{ ...word, form: 'book' }] },
      { words: [{ ...word, updatedAt: -1 }] },
      { words: [{ ...word, updatedAt: 8.64e15 + 1 }] },
      { words: [{ ...word, status: 'bad' }] },
      { words: [{ ...word, examples: [{ ...example, cue: { ...cue, endMs: 1 } }] }] },
      { words: [{ ...word, examples: [{ ...example, videoId: 'kino.watch/' }] }] },
      {
        phrases: [{ ...phrase, videoId: 'kino.watch/#x' }],
        queue: [wordJob, { ...phraseJob, videoId: 'kino.watch/#x' }],
      },
      { phrases: [{ ...phrase, videoId: 'other/video' }] },
      { phrases: [{ ...phrase, text: ' ' }] },
      { phrases: [{ ...phrase, endMs: null }] },
      { phrases: [{ ...phrase, cancelled: true }] },
      { queue: [wordJob, wordJob] },
      { queue: [wordJob, { ...phraseJob, startMs: 5 }] },
      { queue: [phraseJob] },
      { queue: [{ ...wordJob, word: 'missing' }, phraseJob] },
      { queue: [wordJob, { ...phraseJob, text: 'Different text' }] },
    ]) {
      await expect(target.importBackup(JSON.stringify({ ...data, ...patch }), 'replace', save))
        .rejects.toThrow('invalid-backup')
    }
    await expect(target.importBackup('{', 'replace', save)).rejects.toThrow('invalid-backup')
    expect(save).not.toHaveBeenCalled()
    expect(await target.exportBackup(defaults)).toBe(previous)
  })
})
