import { Dexie } from 'dexie'
import { direction } from '../translation/model'
import { backupManagement } from './backup'
import type { Cue } from '../subtitles/timeline'
import {
  dataManagement,
  exampleKey,
  isQueued,
  markKey,
  nextUpdate,
  phraseJob,
  type MarkKey,
  type PhraseJob,
  type PhraseKey,
  type SavedPhrase,
  type WordJob,
  type WordMark,
} from './data'
import {
  wordKey,
  type ExampleAction,
  type MarkDetails,
  type SavedWord,
  type WordExample,
  type WordStatus,
} from './marks'

export type { SavedPhrase, PhraseJob } from './data'

const GOOGLE_LIMIT = 450_000
const DAY_MS = 86_400_000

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
  db.version(4)
    .stores({ wordMarks: '[language+word],language' })
    .upgrade(async (tx) => {
      const table = tx.table<WordMark, MarkKey>('wordMarks')
      const previous = await table.toArray()
      // Multiple old forms may now share a key. Apply the newest status last.
      previous.sort((a, b) => a.updatedAt - b.updatedAt)
      await table.clear()
      await table.bulkPut(
        previous.map((mark) => ({
          ...mark,
          form: mark.word,
          word: markKey(mark.language, mark.word)[1],
          examples: [],
        })),
      )
    })
  const marks = db.table<WordMark, MarkKey>('wordMarks')
  const phrases = db.table<SavedPhrase, PhraseKey>('phrases')
  const queue = db.table<PhraseJob, string>('translationQueue')
  const translations = db.table<{ key: string; value: string }, string>('translationCache')
  const usage = db.table<{ day: number; characters: number }, number>('googleUsage')
  const tables = { db, marks, phrases, queue, translations }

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
        const supported = direction(language)
        await phrases.add({ ...source, translation: null, updatedAt: now, ...(!supported && { cancelled: true }) })
        if (supported) await queue.add(phraseJob(source, now))
      }
      return list(videoId)
    })
  }

  async function pendingPhrase(job: PhraseJob) {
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
    ) return
    const phrase = await phrases.get([job.videoId, job.startMs, job.endMs])
    if (phrase && isQueued(phrase) && phrase.language === job.language && phrase.text === job.text)
      return phrase
  }

  async function pendingWord(job: WordJob) {
    const mark = await marks.get([job.language, job.word])
    if (mark && isQueued(mark) && mark.jobId === job.jobId) return mark
  }

  async function isPending(job: PhraseJob | WordJob) {
    if ('word' in job) return !!(await pendingWord(job))
    return db.transaction('r', phrases, queue, async () => !!(await pendingPhrase(job)))
  }

  // Both cancellation and completion must still refer to the current job.
  async function finish(job: PhraseJob | WordJob, translation: string | null) {
    if ('word' in job) {
      return db.transaction('rw', marks, async () => {
        const mark = await pendingWord(job)
        if (!mark) return false
        await marks.update([job.language, job.word], {
          ...(translation === null ? { cancelled: true } : { translation }),
          jobId: undefined,
          updatedAt: nextUpdate(mark),
        })
        return true
      })
    }
    return db.transaction('rw', phrases, queue, async () => {
      const phrase = await pendingPhrase(job)
      if (!phrase) return false
      await phrases.update([job.videoId, job.startMs, job.endMs], {
        ...(translation === null ? { cancelled: true } : { translation }),
        updatedAt: nextUpdate(phrase),
      })
      await queue.delete(job.id)
      return true
    })
  }

  async function retryPhrase(videoId: string, startMs: number, endMs: number) {
    const key: PhraseKey = [videoId, startMs, endMs]
    return db.transaction('rw', phrases, queue, async () => {
      const phrase = await phrases.get(key)
      if (!phrase?.cancelled || phrase.translation !== null || !direction(phrase.language)) return false
      const updatedAt = nextUpdate(phrase)
      await phrases.update(key, { cancelled: undefined, updatedAt })
      await queue.add(phraseJob(phrase, updatedAt))
      return true
    })
  }

  function retryWords(key?: MarkKey) {
    const selected = key ? marks.where(':id').equals(key) : marks.toCollection()
    return selected.filter((mark) => !!mark.cancelled && !mark.translation).modify((mark) => {
      delete mark.cancelled
      mark.jobId = crypto.randomUUID()
      mark.updatedAt = nextUpdate(mark)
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

  async function setMark(
    language: WordMark['language'],
    word: string,
    status: WordStatus | null,
    details: MarkDetails = {},
  ) {
    const key = markKey(language, word)
    if (status === null) {
      await marks.delete(key)
      return false
    }
    return db.transaction('rw', marks, async () => {
      const current = await marks.get(key)
      const translation = current?.translation?.trim() ? current.translation : details.translation
      const updatedAt = current ? nextUpdate(current) : Date.now()
      const pending = !translation && !current?.cancelled
      await marks.put({
        language,
        word: key[1],
        form: current?.form ?? wordKey(word),
        status,
        translation,
        ...(pending && { jobId: current ? current.jobId : crypto.randomUUID() }),
        ...(!translation && current?.cancelled && { cancelled: true }),
        examples: current?.examples ?? (details.example ? [{ ...details.example, updatedAt }] : []),
        updatedAt,
      })
      return pending
    })
  }

  // Legacy marks have no job ID. Newly saved words get a fresh ID even when
  // deleted and re-added in the same millisecond.
  async function pendingWords(): Promise<WordJob[]> {
    const jobs: WordJob[] = []
    await marks.filter(isQueued).each(({ language, word, jobId }) => {
      jobs.push({ language, word, jobId })
    })
    return jobs
  }

  async function updateExample(
    language: WordMark['language'],
    word: string,
    action: ExampleAction,
    example: WordExample,
    translation?: string,
  ) {
    return db.transaction('rw', marks, async () => {
      const current = await marks.get(markKey(language, word))
      if (!current) return { saved: false, changed: false }
      const updatedAt = nextUpdate(current)
      const text = exampleKey(example.cue.text)
      const match = current.examples.find((item) => exampleKey(item.cue.text) === text)
      if (action === 'delete') {
        if (
          !match ||
          match.videoId !== example.videoId ||
          match.cue.startMs !== example.cue.startMs ||
          match.cue.endMs !== example.cue.endMs
        )
          return { saved: !!match, changed: false }
        current.examples = current.examples.filter((item) => item !== match)
      } else {
        // A lookup can finish after the user saves. Only fill missing translations
        // from the card, and only add another context on an explicit save.
        const append = !match && action === 'save'
        const fillWord = !current.translation && !current.cancelled && !!translation
        const fillLine = match && !match.translation && !!example.translation
        if (!append && !fillWord && !fillLine) return { saved: !!match, changed: false }
        if (append) current.examples.push({ ...example, updatedAt })
        if (fillWord) {
          current.translation = translation
          delete current.jobId
        }
        if (match && fillLine) {
          match.translation = example.translation
          match.updatedAt = updatedAt
        }
      }
      current.updatedAt = updatedAt
      await marks.put(current)
      return { saved: action !== 'delete' && (!!match || action === 'save'), changed: true }
    })
  }

  return {
    ...dataManagement(tables),
    ...backupManagement(tables),
    list,
    toggle,
    async readMarks(language: WordMark['language'], words: string[]): Promise<[string, WordStatus][]> {
      const rows = await marks.bulkGet(words.map((word) => markKey(language, word)))
      return words.flatMap((word, i) => (rows[i] ? [[word, rows[i].status]] : []))
    },
    readSavedWords(language: WordMark['language']): Promise<SavedWord[]> {
      return marks.where('language').equals(language).toArray()
    },
    setMark,
    isPending,
    pendingWords,
    async completeWord(job: WordJob, text: string) {
      const translation = text.replace(/\u0301/gu, '').trim()
      if (!translation || translation.length > 16_384) return false
      return finish(job, translation)
    },
    async complete(job: PhraseJob, translation: string) {
      if (!translation.trim() || job.kind !== 'phrase') return false
      return finish(job, translation)
    },
    cancel: (job: PhraseJob | WordJob) => finish(job, null),
    retryPhrase,
    retryWords: () => retryWords(),
    async retryWord(language: WordMark['language'], word: string) {
      return (await retryWords(markKey(language, word))) > 0
    },
    updateExample,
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
