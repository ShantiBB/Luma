import { Dexie } from 'dexie'
import type { Cue } from '../subtitles/timeline'
import type { WordStatus } from './marks'

type WordMark = { language: 'en' | 'ru'; word: string; status: WordStatus; updatedAt: number }

export type SavedPhrase = Cue & {
  videoId: string
  language: string
  translation: string | null
  updatedAt: number
}

type PhraseKey = [videoId: string, startMs: number, endMs: number]

const GOOGLE_LIMIT = 450_000
const DAY_MS = 86_400_000

export type PhraseJob = {
  id: string
  kind: 'phrase'
  videoId: string
  language: string
  startMs: number
  endMs: number
  text: string
  createdAt: number
}

export function createLibrary(name = 'luma') {
  const db = new Dexie(name)
  db.version(1).stores({
    phrases: '[videoId+startMs+endMs],videoId',
    translationQueue: 'id,createdAt',
  })
  db.version(2).stores({
    translationQueue: 'id,createdAt,[kind+videoId+startMs+endMs]',
    translationCache: 'key',
    googleUsage: 'day',
  })
  db.version(3).stores({ wordMarks: '[language+word]' })
  const marks = db.table<WordMark, [WordMark['language'], string]>('wordMarks')
  const phrases = db.table<SavedPhrase, PhraseKey>('phrases')
  const queue = db.table<PhraseJob, string>('translationQueue')
  const translations = db.table<{ key: string; value: string }, string>('translationCache')
  const usage = db.table<{ day: number; characters: number }, number>('googleUsage')

  async function list(videoId: string): Promise<SavedPhrase[]> {
    // Equal index values are ordered by the compound primary key (start, then end).
    return phrases.where('videoId').equals(videoId).toArray()
  }

  async function toggle(videoId: string, language: string, cue: Cue): Promise<SavedPhrase[]> {
    const { startMs, endMs, text } = cue
    if (
      !Number.isSafeInteger(startMs) ||
      endMs === null ||
      !Number.isSafeInteger(endMs) ||
      endMs <= startMs
    ) {
      throw new RangeError('Invalid phrase interval')
    }
    const key: PhraseKey = [videoId, startMs, endMs]
    return db.transaction('rw', phrases, queue, async () => {
      if (await phrases.get(key)) {
        await phrases.delete(key)
        // The compound index also covers v1 jobs, whose IDs were derived from the interval.
        await queue
          .where('[kind+videoId+startMs+endMs]')
          .equals(['phrase', ...key])
          .delete()
      } else {
        const source = { videoId, language, startMs, endMs, text }
        const now = Date.now()
        // A re-added phrase gets a new identity even within the same millisecond.
        const id = crypto.randomUUID()
        await phrases.add({ ...source, translation: null, updatedAt: now })
        await queue.add({ id, kind: 'phrase', ...source, createdAt: now })
      }
      return list(videoId)
    })
  }

  async function complete(job: PhraseJob, translation: string): Promise<boolean> {
    if (!translation.trim() || job.kind !== 'phrase') return false
    return db.transaction('rw', phrases, queue, async () => {
      const current = await queue.get(job.id)
      if (
        !current ||
        current.kind !== 'phrase' ||
        current.createdAt !== job.createdAt ||
        current.videoId !== job.videoId ||
        current.startMs !== job.startMs ||
        current.endMs !== job.endMs ||
        current.language !== job.language ||
        current.text !== job.text
      ) {
        return false
      }
      const key: PhraseKey = [current.videoId, current.startMs, current.endMs]
      const phrase = await phrases.get(key)
      if (
        !phrase ||
        phrase.translation !== null ||
        phrase.language !== current.language ||
        phrase.text !== current.text
      ) {
        return false
      }
      await phrases.update(key, {
        translation,
        updatedAt: Math.max(Date.now(), phrase.updatedAt + 1),
      })
      await queue.delete(current.id)
      return true
    })
  }

  async function reserveGoogle(characters: number, now = Date.now()): Promise<boolean> {
    if (!Number.isSafeInteger(characters) || characters <= 0 || !Number.isSafeInteger(now)) return false
    const day = Math.floor(now / DAY_MS)
    return db.transaction('rw', usage, async () => {
      // Charge the entire oldest UTC day, including the part before the cutoff.
      // Keep later days if the local clock moved backwards.
      await usage
        .where('day')
        .below(day - 31)
        .delete()
      const entries = await usage.toArray()
      const total = entries.reduce((sum, entry) => sum + entry.characters, 0)
      if (total + characters > GOOGLE_LIMIT) return false
      const today = entries.find((entry) => entry.day === day)
      await usage.put({ day, characters: (today?.characters ?? 0) + characters })
      return true
    })
  }

  return {
    list,
    toggle,
    async readMarks(language: WordMark['language'], words: string[]): Promise<[string, WordStatus][]> {
      const rows = await marks.bulkGet(words.map((word) => [language, word]))
      return rows.flatMap((row) => (row ? [[row.word, row.status]] : []))
    },
    async setMark(language: WordMark['language'], word: string, status: WordStatus | null) {
      if (status === null) await marks.delete([language, word])
      else await marks.put({ language, word, status, updatedAt: Date.now() })
    },
    complete,
    reserveGoogle,
    pending: async () => queue.orderBy('createdAt').toArray(),
    cached: async (key: string) => (await translations.get(key))?.value,
    async cache(key: string, value: string): Promise<void> {
      await translations.put({ key, value })
    },
    clearCache: async () => translations.clear(),
    close: () => db.close(),
  }
}
