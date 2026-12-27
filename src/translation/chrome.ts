import type { Direction, LocalFailure, LocalResult } from './model'

// Translator is exposed on Window, not in the MV3 service worker.
type Options = { sourceLanguage: string; targetLanguage: string }
type Session = {
  translate(text: string, options: { signal: AbortSignal }): Promise<string>
  destroy(): void
}
type TranslatorAPI = {
  availability(options: Options): Promise<'unavailable' | 'downloadable' | 'downloading' | 'available'>
  create(options: Options & { signal: AbortSignal }): Promise<Session>
}
type Opening = Session | LocalFailure

export function createChromeTranslator(onReady: () => void) {
  const lifetime = new AbortController()
  const { signal } = lifetime
  const sessions = new Map<string, Promise<Opening>>()

  async function open(pair: Direction): Promise<Opening> {
    const api = (globalThis as { Translator?: TranslatorAPI }).Translator
    if (!api) return { error: 'chrome-unavailable' }
    const options = { sourceLanguage: pair.source, targetLanguage: pair.target }
    try {
      const state = await api.availability(options)
      if (state === 'unavailable') return { error: 'chrome-unavailable' }
      // Chrome can report "downloadable" even when the language pack is installed.
      // Let create() decide whether user activation is actually necessary.
      const session = await api.create({ ...options, signal })
      if (signal.aborted) {
        session.destroy()
        return { error: 'no-page' }
      }
      return session
    } catch (error) {
      if (signal.aborted) return { error: 'no-page' }
      if (error instanceof DOMException && error.name === 'NotAllowedError') return { error: 'activation' }
      return { error: 'chrome-unavailable' }
    }
  }

  function prepare(key: string, pair: Direction) {
    const existing = sessions.get(key)
    if (existing) return existing
    const opening = open(pair)
    // A language pack can outlive a worker message. Notify the player and
    // resume the queue when it finishes instead of holding the channel open.
    const pending = new Promise<Opening>((resolve) => {
      let slow = false
      const timer = setTimeout(() => {
        slow = true
        resolve({ error: 'preparing' })
      }, 800)
      void opening.then((result) => {
        clearTimeout(timer)
        if (slow && !signal.aborted) {
          sessions.set(key, Promise.resolve(result))
          onReady()
        }
        resolve(result)
      })
    })
    sessions.set(key, pending)
    return pending
  }

  return {
    async translate(text: string, pair: Direction): Promise<LocalResult> {
      if (signal.aborted) return { error: 'no-page' }
      const key = pair.source + '-' + pair.target
      const opening = prepare(key, pair)
      const session = await opening
      if ('error' in session) {
        if (session.error !== 'preparing' && sessions.get(key) === opening) sessions.delete(key)
        return session
      }
      try {
        const answer = await session.translate(text, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
        })
        if (signal.aborted) return { error: 'no-page' }
        return answer?.trim() ? { text: answer.trim() } : { error: 'temporary' }
      } catch (error) {
        if (signal.aborted) return { error: 'no-page' }
        if (
          error instanceof DOMException &&
          error.name === 'InvalidStateError' &&
          sessions.get(key) === opening
        )
          sessions.delete(key)
        return { error: 'temporary' }
      }
    },
    dispose() {
      lifetime.abort()
      for (const session of sessions.values()) {
        void session.then((value) => {
          if ('destroy' in value) value.destroy()
        })
      }
      sessions.clear()
    },
  }
}
