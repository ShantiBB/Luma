import type { Dexie, Table } from 'dexie'
import type { Cue } from '../subtitles/timeline'
import { lemma } from '../vocabulary/words'
import { wordKey, type SavedWord, type WordExample } from './marks'

export type DataStats = {
  words: number
  phrases: number
  queue: number
  dictionaryBytes: number
  cacheBytes: number
}

export type DataSelection = {
  words?: boolean
  phrases?: boolean
  queue?: boolean
  cache?: boolean
}

export type SavedExample = WordExample & { updatedAt?: number }
export type WordMark = Omit<SavedWord, 'examples'> & {
  language: 'en' | 'ru'
  form: string
  updatedAt: number
  examples: SavedExample[]
  jobId?: string
}
export type MarkKey = [WordMark['language'], string]
export type WordJob = Pick<WordMark, 'language' | 'word' | 'jobId'>

type PhraseSource = Cue & { videoId: string; language: string; endMs: number }
export type SavedPhrase = PhraseSource & {
  translation: string | null
  updatedAt: number
  cancelled?: boolean
}
export type PhraseKey = [videoId: string, startMs: number, endMs: number]
export type PhraseJob = PhraseSource & { id: string; kind: 'phrase'; createdAt: number }

export type LibraryTables = {
  db: Dexie
  marks: Table<WordMark, MarkKey>
  phrases: Table<SavedPhrase, PhraseKey>
  queue: Table<PhraseJob, string>
  translations: Table<{ key: string; value: string }, string>
}

export function markKey(language: WordMark['language'], word: string): MarkKey {
  return [language, language === 'en' ? lemma(word) : wordKey(word)]
}

export function exampleKey(text: string) {
  return text
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/[\p{P}\s]+$/gu, '')
}

export function phraseJob(source: PhraseSource, createdAt: number): PhraseJob {
  const { videoId, language, startMs, endMs, text } = source
  return { id: crypto.randomUUID(), kind: 'phrase', videoId, language, startMs, endMs, text, createdAt }
}

export const MAX_TIMESTAMP = 8.64e15 // Largest representable JavaScript Date.

export function nextUpdate(record: { updatedAt: number }) {
  return Math.min(MAX_TIMESTAMP, Math.max(Date.now(), record.updatedAt + 1))
}

export function isQueued(record: WordMark | SavedPhrase) {
  return !record.cancelled && !record.translation?.trim()
}

export function dataManagement({ db, marks, phrases, queue, translations }: LibraryTables) {
  function stats(): Promise<DataStats> {
    // IndexedDB exposes no per-store size. Count serialized bytes incrementally
    // so opening settings does not require loading the entire cache into memory.
    const encoder = new TextEncoder()
    const size = (record: unknown) => encoder.encode(JSON.stringify(record)).byteLength
    return db.transaction('r', [marks, phrases, queue, translations], async () => {
      const result = { words: 0, phrases: 0, queue: await queue.count(), dictionaryBytes: 0, cacheBytes: 0 }
      await marks.each((mark) => {
        result.words++
        result.dictionaryBytes += size(mark)
        if (isQueued(mark)) result.queue++
      })
      await phrases.each((phrase) => {
        result.phrases++
        result.dictionaryBytes += size(phrase)
      })
      await translations.each((cached) => {
        result.cacheBytes += size(cached)
      })
      return result
    })
  }

  function clearData(selection: DataSelection) {
    return db.transaction('rw', [marks, phrases, queue, translations], async () => {
      if (selection.words === true) await marks.clear()
      else if (selection.queue === true) {
        await marks.filter(isQueued).modify((mark) => {
          mark.cancelled = true
          delete mark.jobId
          mark.updatedAt = nextUpdate(mark)
        })
      }
      if (selection.phrases === true) await phrases.clear()
      else if (selection.queue === true) {
        await phrases.filter(isQueued).modify((phrase) => {
          phrase.cancelled = true
          phrase.updatedAt = nextUpdate(phrase)
        })
      }
      if (selection.phrases === true || selection.queue === true) await queue.clear()
      if (selection.cache === true) await translations.clear()
    })
  }

  return { stats, clearData }
}
