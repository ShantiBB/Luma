import { translators, needsKey, type TranslationProvider, type WordSource } from '../translation/model'
import { contextInvalidated, observeLocalChanges } from './local-changes'

export const defaultShortcuts = {
  previousHotkey: 'A',
  repeatHotkey: 'S',
  nextHotkey: 'D',
  panelHotkey: 'Alt+L',
}

export const appearanceDefaults = {
  subtitleSize: 32,
  translationSize: 24,
  subtitleAutoScale: true,
  subtitleLocked: true,
  subtitleBottom: 10,
  subtitleOpacity: 50,
}

export const defaults = {
  enabled: true,
  uiTheme: 'dark' as 'dark' | 'light' | 'system',
  infoNotifications: true,
  uiLanguage: 'auto' as 'auto' | 'ru' | 'en',
  'kino.watch': true,
  'youtube.com': true,
  panelOpen: false,
  panelWidth: 360,
  showPhraseButtons: true,
  ...defaultShortcuts,
  ...appearanceDefaults,
  pause: 'end' as 'now' | 'off' | 'end',
  pauseAfterReplay: true,
  resumeMs: 300,
  translator: 'deepl' as TranslationProvider,
  wordTranslator: 'inherit' as WordSource,
  microsoftRegion: '',
  autoFallback: false,
  myMemoryFallback: false,
  fallbackTranslator: 'google' as TranslationProvider,
  dualSubtitles: false,
  quickTranslate: true,
  hoverDelayMs: 300,
  translationRevision: '',
}
export type Settings = typeof defaults

export function fallbackFor({
  translator,
  fallbackTranslator,
}: Pick<Settings, 'translator' | 'fallbackTranslator'>): TranslationProvider {
  if (translators.includes(fallbackTranslator) && fallbackTranslator !== translator)
    return fallbackTranslator
  // Profiles from the two-provider version always alternated between DeepL and Google.
  return translator === 'deepl' ? 'google' : 'deepl'
}

// Preserve the previous local default and explicit MyMemory opt-in for profiles without keys.
export function translationSettings(settings: Settings, configured: boolean): Settings {
  if (configured || !needsKey(settings.translator)) return settings
  return {
    ...settings,
    translator: 'chrome',
    autoFallback: settings.autoFallback && settings.fallbackTranslator === 'mymemory',
    ...(settings.myMemoryFallback && { autoFallback: true, fallbackTranslator: 'mymemory' as const }),
  }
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
