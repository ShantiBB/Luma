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

async function readCachedLine(input: Input): Promise<Result | undefined> {
  try {
    if (!chrome.runtime?.id) return
    const result = await chrome.runtime.sendMessage({ type: 'luma:translate', input, cacheOnly: true })
    if (result?.cached && result.text) return result
  } catch {
    // The regular lookup can retry once the panel stops moving.
  }
}

// The worker owns the persistent cache. Keep a few recent lines in the player
// so a prepared caption can render synchronously, even on its first frame.
export function createLineBuffer(request = requestLookup, cached = readCachedLine) {
  const ready = new Map<string, Result>()
  const pending = new Map<string, Promise<Result>>()
  function remember(id: string, result: Result) {
    if ('text' in result) {
      ready.set(id, result)
      if (ready.size > 32) ready.delete(ready.keys().next().value!)
    }
    return result
  }
  async function read(input: Input, id: string) {
    const hit = ready.get(id) ?? pending.get(id)
    if (hit) return hit
    const result = await cached(input)
    if (result) return ready.get(id) ?? remember(id, result)
  }
  function load(input: Input, id: string) {
    const hit = ready.get(id)
    // Keep a prepared backup visible, but let the worker check whether the
    // primary can be used again. It owns both the deadline and provider caches.
    if (hit && !hit.primaryError) return Promise.resolve(hit)
    const running = pending.get(id)
    if (running) return running
    const task = request(input)
      .then((result) => remember(id, result))
      .finally(() => pending.delete(id))
    pending.set(id, task)
    return task
  }
  // Only one panel row can be in flight. Playback joins that row if it
  // matches or starts immediately, ahead of the rest of the panel.
  let panel: Promise<unknown> = Promise.resolve()
  function loadPanel(input: Input, id: string, signal: AbortSignal) {
    const shared = pending.get(id)
    if (shared) return shared
    const task = panel.then(async () => {
      while (pending.size && !signal.aborted) {
        const current = pending.get(id)
        if (current) return current
        await Promise.allSettled(pending.values())
      }
      if (!signal.aborted) return load(input, id)
    })
    panel = task.catch(() => {})
    return task
  }
  return { peek: (id: string) => ready.get(id), read, load, loadPanel }
}
