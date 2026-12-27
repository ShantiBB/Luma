import type { SavedPhrase } from './phrases'
import type { Cue } from '../subtitles/timeline'
import { isVideoId, type Site } from './sites'
import { libraryError } from './storage-error'

type Request =
  | { type: 'phrases:list'; videoId: string }
  | { type: 'phrases:retry'; videoId: string; startMs: number; endMs: number }
  | { type: 'phrases:toggle'; videoId: string; language: string; cue: Cue }

export function isLibraryRequest(value: unknown, sender?: Site): value is Request {
  if (!value || typeof value !== 'object') return false
  const msg = value as Partial<Request>
  if (!isVideoId(msg.videoId, sender)) return false
  if (msg.type === 'phrases:list') return true
  if (msg.type === 'phrases:retry')
    return Number.isSafeInteger(msg.startMs) && Number.isSafeInteger(msg.endMs) &&
      msg.endMs! > msg.startMs!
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
  if (!Array.isArray(response?.phrases)) throw libraryError(response)
  return response.phrases
}
