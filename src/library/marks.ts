import { direction, type Direction } from '../translation/model'

export type WordStatus = 'learn' | 'known'

type MarkRequest =
  | { type: 'marks:read'; language: Direction['source']; words: string[] }
  | { type: 'marks:set'; language: Direction['source']; word: string; status: WordStatus | null }

export function wordKey(word: string): string {
  return word.trim().toLowerCase().replace(/[‘’ʼ]/gu, "'").normalize('NFC')
}

export function token(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 256) return
  const word = wordKey(value)
  if (/^\p{L}[\p{L}\p{M}]*(?:['-]\p{L}[\p{L}\p{M}]*)*$/u.test(word)) return word
}

export function parseMarkRequest(value: unknown): MarkRequest | undefined {
  if (!value || typeof value !== 'object') return
  const msg = value as Partial<MarkRequest>
  if (typeof msg.language !== 'string' || msg.language.length > 64) return
  const language = direction(msg.language)?.source
  if (!language) return
  if (msg.type === 'marks:set') {
    const word = token(msg.word)
    const { status } = msg
    if (word && (status === 'learn' || status === 'known' || status === null)) {
      return { type: msg.type, language, word, status }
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

export async function setMark(language: string, word: string, status: WordStatus | null): Promise<void> {
  const response = await chrome.runtime.sendMessage({ type: 'marks:set', language, word, status })
  if (response?.ok !== true) throw new Error('library-unavailable')
}
