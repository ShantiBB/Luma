import type { Cue } from '../subtitles/timeline'
import { direction, type Direction } from '../translation/model'
import { isVideoId, type Site } from './sites'
import { libraryError } from './storage-error'

export type WordStatus = 'learn' | 'known'
export type WordExample = { videoId: string; cue: Cue; translation?: string }
export type SavedWord = {
  cancelled?: boolean
  word: string
  status: WordStatus
  translation?: string
  examples: WordExample[]
}
export type MarkDetails = { translation?: string; example?: WordExample }
export type ExampleAction = 'sync' | 'save' | 'delete'
type Language = Direction['source']

type MarkRequest =
  | { type: 'marks:read'; language: Language; words: string[] }
  | { type: 'marks:list'; language: Language }
  | ({ type: 'marks:set'; language: Language; word: string; status: WordStatus | null } & MarkDetails)
  | {
      type: 'marks:example'
      language: Language
      word: string
      action: ExampleAction
      example: WordExample
      translation?: string
    }

export function wordKey(word: string): string {
  return word.trim().toLowerCase().replace(/[‘’ʼ]/gu, "'").normalize('NFC')
}

export function token(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 256) return
  const word = wordKey(value)
  if (/^\p{L}[\p{L}\p{M}]*(?:['-]\p{L}[\p{L}\p{M}]*)*$/u.test(word)) return word
}

function validTranslation(value: unknown) {
  return value === undefined || (typeof value === 'string' && value.length <= 16_384 && !!value.trim())
}

export function parseExample(value: unknown, sender?: Site): WordExample | undefined {
  if (!value || typeof value !== 'object') return
  const { videoId, cue, translation } = value as Partial<WordExample>
  if (
    !isVideoId(videoId, sender) ||
    !cue ||
    typeof cue.text !== 'string' ||
    !cue.text.trim() ||
    cue.text.length > 16_384 ||
    !Number.isSafeInteger(cue.startMs) ||
    (cue.endMs !== null && (!Number.isSafeInteger(cue.endMs) || cue.endMs <= cue.startMs)) ||
    !validTranslation(translation)
  )
    return
  const { startMs, endMs, text } = cue
  return { videoId, cue: { startMs, endMs, text }, translation }
}

export function parseMarkRequest(value: unknown, sender?: Site): MarkRequest | undefined {
  if (!value || typeof value !== 'object') return
  const msg = value as Partial<MarkRequest>
  if (typeof msg.language !== 'string' || msg.language.length > 64) return
  const language = direction(msg.language)?.source
  if (!language) return
  if (msg.type === 'marks:list') return { type: msg.type, language }
  if (msg.type === 'marks:set' || msg.type === 'marks:example') {
    const word = token(msg.word)
    if (!word || !validTranslation(msg.translation)) return
    const example = parseExample(msg.example, sender)
    if (msg.example !== undefined && !example) return
    const translation = msg.translation?.replace(/\u0301/gu, '').trim()
    if (msg.type === 'marks:example') {
      const { action } = msg
      if (!example || (action !== 'sync' && action !== 'save' && action !== 'delete')) return
      return { type: msg.type, language, word, action, example, translation }
    }
    if (msg.type === 'marks:set') {
      const { status } = msg
      if (status === 'learn' || status === 'known' || status === null) {
        return { type: msg.type, language, word, status, example, translation }
      }
    }
  }
  if (msg.type === 'marks:read' && Array.isArray(msg.words) && msg.words.length <= 8192) {
    const words = new Set<string>()
    let remaining = 16_384
    for (const raw of msg.words) {
      const word = token(raw)
      if (!word) return
      remaining -= raw.length
      if (remaining < 0) return
      words.add(word)
    }
    return { type: msg.type, language, words: [...words] }
  }
}

export async function readMarks(language: string, words: string[]): Promise<Map<string, WordStatus>> {
  if (!words.length || !direction(language)) return new Map()
  const response = await chrome.runtime.sendMessage({ type: 'marks:read', language, words })
  if (!Array.isArray(response?.marks)) throw new Error('library-unavailable')
  return new Map(response.marks)
}

export async function readSavedWords(
  language: string,
): Promise<{ words: SavedWord[]; translating: boolean }> {
  if (!direction(language)) return { words: [], translating: false }
  const response = await chrome.runtime.sendMessage({ type: 'marks:list', language })
  if (!Array.isArray(response?.words)) throw new Error('library-unavailable')
  return { words: response.words, translating: response.translating === true }
}

export async function retryWordTranslations(language?: string, word?: string) {
  const response = await chrome.runtime.sendMessage({ type: 'marks:retry', language, word })
  if (response?.ok !== true) throw libraryError(response)
}

export async function setMark(
  language: string,
  word: string,
  status: WordStatus | null,
  details: MarkDetails = {},
): Promise<void> {
  const response = await chrome.runtime.sendMessage({
    type: 'marks:set',
    language,
    word,
    status,
    ...details,
  })
  if (response?.ok !== true) throw libraryError(response)
}

export async function updateExample(
  language: string,
  word: string,
  action: ExampleAction,
  example: WordExample,
  translation?: string,
): Promise<boolean> {
  const response = await chrome.runtime.sendMessage({
    type: 'marks:example',
    language,
    word,
    action,
    example,
    translation,
  })
  if (typeof response?.saved !== 'boolean') throw libraryError(response)
  return response.saved
}

export async function deleteExample(
  language: string,
  word: string,
  videoId: string,
  cue: Cue,
): Promise<void> {
  await updateExample(language, word, 'delete', { videoId, cue })
}
