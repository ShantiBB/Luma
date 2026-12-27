import { Dexie } from 'dexie'
import { exportBackupSettings, importBackupSettings } from './backup-settings'
import {
  exampleKey,
  isQueued,
  markKey,
  MAX_TIMESTAMP,
  phraseJob,
  type LibraryTables,
  type PhraseKey,
  type SavedExample,
  type SavedPhrase,
  type WordMark,
} from './data'
import { parseExample, token } from './marks'
import type { SettingsPatch, SettingsSnapshot } from './settings'
import { isVideoId } from './sites'

export type ImportMode = 'merge' | 'replace'
export const MAX_BACKUP_BYTES = 24 * 1024 * 1024

function checkSize(json: string) {
  if (json.length > MAX_BACKUP_BYTES || new TextEncoder().encode(json).byteLength > MAX_BACKUP_BYTES)
    throw new Error('backup-too-large')
}

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('invalid-backup')
}

function record(value: unknown): Record<string, unknown> {
  valid(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}

function timestamp(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= MAX_TIMESTAMP
}

function text(value: unknown, limit = 16_384): value is string {
  return typeof value === 'string' && value.length <= limit && !!value.trim()
}

function uniqueExamples(examples: SavedExample[]) {
  const unique = new Map<string, SavedExample>()
  for (const example of examples) {
    const key = exampleKey(example.cue.text)
    const other = unique.get(key)
    if (!other || (example.updatedAt ?? 0) > (other.updatedAt ?? 0)) unique.set(key, example)
  }
  return [...unique.values()]
}

function mergeWord(incoming: WordMark, current?: WordMark): WordMark {
  if (isQueued(incoming)) incoming.jobId = crypto.randomUUID()
  if (!current) return incoming
  const winner = incoming.updatedAt > current.updatedAt ? incoming : current
  // Profiles from before example timestamps inherit the original word edit date.
  const previous = current.examples.map((item) => ({
    ...item,
    updatedAt: item.updatedAt ?? current.updatedAt,
  }))
  return { ...winner, examples: uniqueExamples([...previous, ...incoming.examples]) }
}

// Project every level on both export and import. Never spread a DB row or
// untrusted JSON object into a file, an IndexedDB record or a settings update.
function savedWord(value: unknown): WordMark {
  const row = record(value)
  const { language, word, form, status, translation, updatedAt, cancelled } = row
  valid(language === 'en' || language === 'ru')
  valid(typeof form === 'string' && token(form) === form && word === markKey(language, form)[1])
  valid(status === 'known' || status === 'learn')
  valid(translation === undefined || text(translation))
  valid(cancelled === undefined || (cancelled === true && !translation))
  valid(timestamp(updatedAt) && Array.isArray(row.examples))
  const examples = row.examples.map((item: unknown) => {
    const example = parseExample(item)
    const time = record(item).updatedAt
    valid(example && (time === undefined || timestamp(time)))
    return { ...example, updatedAt: time ?? updatedAt }
  })
  return {
    language, word, form, status, translation, updatedAt, cancelled,
    examples: uniqueExamples(examples),
  }
}

function interval(row: Record<string, unknown>) {
  const { videoId, startMs, endMs } = row
  valid(isVideoId(videoId) && typeof startMs === 'number' && typeof endMs === 'number')
  valid(Number.isSafeInteger(startMs) && Number.isSafeInteger(endMs) && endMs > startMs)
  return { videoId, startMs, endMs }
}

function savedPhrase(value: unknown): SavedPhrase {
  const row = record(value)
  const { language, translation, updatedAt, cancelled } = row
  valid(typeof language === 'string' && language.length <= 64 && text(row.text))
  valid(translation === null || text(translation, 65_536))
  valid(cancelled === undefined || (cancelled === true && translation === null))
  valid(timestamp(updatedAt))
  return { ...interval(row), language, text: row.text, translation, updatedAt, cancelled }
}

function phraseKey({ videoId, startMs, endMs }: ReturnType<typeof interval>): PhraseKey {
  return [videoId, startMs, endMs]
}

function phraseId(phrase: ReturnType<typeof interval>) {
  return JSON.stringify(phraseKey(phrase))
}

// Queue entries reference saved rows. A file cannot supply independent text
// for a paid lookup or resurrect a translation that the user cancelled.
function checkQueue(words: WordMark[], phrases: SavedPhrase[], queue: unknown[]) {
  const wordIds = new Set(words.map(({ language, word }) => JSON.stringify([language, word])))
  const phraseIds = new Set(phrases.map(phraseId))
  valid(wordIds.size === words.length && phraseIds.size === phrases.length)
  for (const word of words) {
    if (!isQueued(word)) wordIds.delete(JSON.stringify([word.language, word.word]))
  }
  for (const phrase of phrases) {
    if (!isQueued(phrase)) phraseIds.delete(phraseId(phrase))
  }
  const created = new Map<string, number>()
  for (const item of queue) {
    const job = record(item)
    if (job.kind === 'word') {
      valid(Object.keys(job).every((key) => ['kind', 'language', 'word'].includes(key)))
      valid(typeof job.language === 'string' && typeof job.word === 'string')
      valid(wordIds.delete(JSON.stringify([job.language, job.word])))
    } else {
      valid(job.kind === 'phrase' && timestamp(job.createdAt))
      valid(Object.keys(job).every((key) => ['kind', 'videoId', 'startMs', 'endMs', 'createdAt'].includes(key)))
      const id = phraseId(interval(job))
      valid(phraseIds.delete(id))
      created.set(id, job.createdAt)
    }
  }
  valid(!wordIds.size && !phraseIds.size)
  return created
}

function readBackup(json: string) {
  valid(typeof json === 'string')
  checkSize(json)
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw new Error('invalid-backup')
  }
  const data = record(value)
  valid(data.format === 'luma' && Number.isSafeInteger(data.version))
  if (data.version !== 1 && data.version !== 2) throw new Error('unsupported-backup-version')
  valid(Object.keys(data).every((key) => ['format', 'version', 'words', 'phrases', 'queue', 'settings'].includes(key)))
  valid(Array.isArray(data.words) && Array.isArray(data.phrases) && Array.isArray(data.queue))
  const words = data.words.map(savedWord)
  const phrases = data.phrases.map(savedPhrase)
  const created = checkQueue(words, phrases, data.queue)
  return { words, phrases, created, settings: importBackupSettings(record(data.settings), data.version) }
}

export function validateBackup(json: string): void {
  readBackup(json)
}

export function backupManagement({ db, marks, phrases, queue }: LibraryTables) {
  async function exportBackup(settings: SettingsSnapshot) {
    const data = await db.transaction('r', marks, phrases, queue, async () => {
      const words = (await marks.toArray()).map(savedWord)
      const lines = (await phrases.toArray()).map(savedPhrase)
      const jobs = await queue.orderBy('createdAt').toArray()
      return {
        words,
        phrases: lines,
        queue: [
          ...words.filter(isQueued).map(({ language, word }) => ({ kind: 'word', language, word })),
          ...jobs.map((job) => {
            valid(timestamp(job.createdAt))
            return { kind: 'phrase', ...interval(job), createdAt: job.createdAt }
          }),
        ],
      }
    })
    checkQueue(data.words, data.phrases, data.queue)
    const json = JSON.stringify({ format: 'luma', version: 2, ...data, settings: exportBackupSettings(settings) })
    checkSize(json)
    return json
  }

  async function importBackup(
    json: string,
    mode: ImportMode = 'merge',
    saveSettings?: (settings: SettingsPatch) => Promise<void>,
  ) {
    valid(mode === 'merge' || mode === 'replace')
    const data = readBackup(json)
    await db.transaction('rw', marks, phrases, queue, async () => {
      if (mode === 'replace') {
        await marks.clear()
        await phrases.clear()
        await queue.clear()
      }
      const localWords = mode === 'merge'
        ? await marks.bulkGet(data.words.map(({ language, word }) => [language, word]))
        : []
      await marks.bulkPut(data.words.map((row, i) => mergeWord(row, localWords[i])))

      const localPhrases = mode === 'merge'
        ? await phrases.bulkGet(data.phrases.map(phraseKey))
        : []
      const incoming = data.phrases.filter((row, i) => {
        const current = localPhrases[i]
        return !current || row.updatedAt > current.updatedAt
      })
      if (mode === 'merge' && incoming.length) {
        const keys = incoming.map((row) => ['phrase', ...phraseKey(row)])
        await queue.where('[kind+videoId+startMs+endMs]').anyOf(keys).delete()
      }
      await phrases.bulkPut(incoming)
      const jobs = incoming.filter(isQueued).map((phrase) =>
        phraseJob(phrase, data.created.get(phraseId(phrase))!))
      await queue.bulkAdd(jobs)

      // Await the external settings write last. A rejection aborts all DB changes.
      if (saveSettings) await Dexie.waitFor(saveSettings(data.settings))
    })
  }

  return { exportBackup, importBackup }
}
