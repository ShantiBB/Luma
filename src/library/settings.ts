import { providers, type Provider } from '../translation/model'
import { contextInvalidated, observeLocalChanges } from './local-changes'

export const defaults = {
  enabled: true,
  'kino.watch': true,
  pause: 'end' as 'now' | 'off' | 'end',
  pauseAfterReplay: true,
  resumeMs: 300,
  translator: 'deepl' as Provider,
  autoFallback: false,
  fallbackTranslator: 'google' as Provider,
  dualSubtitles: false,
  quickTranslate: true,
  hoverDelayMs: 300,
  translationRevision: '',
}
export type Settings = typeof defaults

export function fallbackFor({
  translator,
  fallbackTranslator,
}: Pick<Settings, 'translator' | 'fallbackTranslator'>): Provider {
  if (providers.includes(fallbackTranslator) && fallbackTranslator !== translator)
    return fallbackTranslator
  // Profiles from the two-provider version always alternated between DeepL and Google.
  return translator === 'deepl' ? 'google' : 'deepl'
}

export function observeSettings(onChange: (settings: Settings) => void) {
  let version = 0
  const read = async () => {
    if (!chrome.runtime?.id) return
    const request = ++version
    let values: Settings
    try {
      values = (await chrome.storage.local.get(defaults)) as Settings
    } catch (error) {
      if (contextInvalidated(error)) return
      throw error
    }
    if (version === request && chrome.runtime?.id) onChange(values)
  }
  const unsubscribe = observeLocalChanges((keys) => {
    if (Object.keys(keys).some((k) => Object.hasOwn(defaults, k))) void read()
  })
  void read()
  return () => {
    ++version
    unsubscribe()
  }
}
