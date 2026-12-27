import type { Settings } from '../library/settings'
import type { Input, Result } from './model'

export function lookupId(input: Input, settings: Settings, more = false) {
  const { kind, text, language } = input
  return JSON.stringify([
    kind,
    kind === 'word' && settings.wordTranslator,
    kind === 'word' && settings.wordTranslator === 'microsoft' && settings.microsoftRegion,
    more,
    text,
    language,
    settings.translator,
    settings.autoFallback,
    settings.autoFallback && settings.fallbackTranslator,
    settings.myMemoryFallback,
    settings.translationRevision,
  ])
}

export async function requestLookup(input: Input, more = false): Promise<Result> {
  try {
    if (!chrome.runtime?.id) return { error: 'disabled' }
    const result = await chrome.runtime.sendMessage({
      type: more ? 'luma:meanings' : 'luma:translate',
      input,
    })
    return result ?? { error: 'storage' }
  } catch {
    return { error: 'storage' }
  }
}

// The worker owns the persistent cache. Keep a few recent lines in the player
// so a prepared caption can render synchronously, even on its first frame.
export function createLineBuffer(request = requestLookup) {
  const ready = new Map<string, Result>()
  const pending = new Map<string, Promise<Result>>()
  function load(input: Input, id: string) {
    const hit = ready.get(id)
    if (hit) return Promise.resolve(hit)
    const running = pending.get(id)
    if (running) return running
    const task = request(input).then((result) => {
      pending.delete(id)
      if ('text' in result) {
        ready.set(id, result)
        if (ready.size > 32) ready.delete(ready.keys().next().value!)
      }
      return result
    })
    pending.set(id, task)
    return task
  }
  return { peek: (id: string) => ready.get(id), load }
}
