import type { SavedPhrase } from './phrases'
import type { Cue } from '../subtitles/timeline'

type Request =
  | { type: 'phrases:list'; videoId: string }
  | { type: 'phrases:toggle'; videoId: string; language: string; cue: Cue }

export function isLibraryRequest(value: unknown): value is Request {
  if (!value || typeof value !== 'object') return false
  const msg = value as Partial<Request>
  if (
    typeof msg.videoId !== 'string' ||
    !msg.videoId.startsWith('kino.watch/') ||
    msg.videoId.length > 1024
  )
    return false
  if (msg.type === 'phrases:list') return true
  if (msg.type !== 'phrases:toggle' || typeof msg.language !== 'string' || msg.language.length > 64)
    return false
  const cue = msg.cue
  return (
    !!cue &&
    typeof cue.text === 'string' &&
    cue.text.length > 0 &&
    cue.text.length <= 16_384 &&
    Number.isSafeInteger(cue.startMs) &&
    Number.isSafeInteger(cue.endMs) &&
    cue.endMs !== null &&
    cue.endMs > cue.startMs
  )
}

export async function requestPhrases(request: Request): Promise<SavedPhrase[]> {
  const response = await chrome.runtime.sendMessage(request)
  if (!Array.isArray(response?.phrases)) throw new Error('library-unavailable')
  return response.phrases
}
