import { translators, needsKey, type TranslationProvider, type WordSource } from '../translation/model'
import { contextInvalidated, observeLocalChanges } from './local-changes'
import { bySite, sites, type Site } from './sites'

export const defaultShortcuts = {
  previousHotkey: 'A',
  repeatHotkey: 'S',
  nextHotkey: 'D',
  panelHotkey: 'Alt+L',
}

export const subtitleFonts = ['Roboto', 'Arial', 'Verdana', 'Georgia', 'Courier New'] as const
export const subtitleBackgrounds = ['line', 'block', 'none'] as const
export const appearanceRanges = {
  subtitleSize: [12, 96],
  translationSize: [10, 96],
  subtitleWeight: [100, 900],
  translationWeight: [100, 900],
  subtitleRadius: [0, 32],
  subtitleLineGap: [0, 48],
  subtitleBottom: [0, 90],
  subtitleOpacity: [0, 100],
} as const

export const appearanceDefaults = {
  subtitleFont: 'Roboto' as (typeof subtitleFonts)[number],
  subtitleSize: 25,
  translationSize: 20,
  subtitleWeight: 725,
  translationWeight: 600,
  subtitleColor: '#ffffff',
  translationColor: '#e0e0e4',
  learnColor: '#ffaf63',
  knownColor: '#92ffce',
  subtitleBackground: 'line' as (typeof subtitleBackgrounds)[number],
  subtitleBackgroundColor: '#141414',
  subtitleRadius: 4,
  subtitleLineGap: 4,
  subtitleShadow: true,
  subtitleAutoScale: true,
  subtitleLocked: true,
  subtitleBottom: 10,
  subtitleOpacity: 50,
}

export const playerDefaults = {
  panelOpen: false,
  panelWidth: 360,
  showPhraseButtons: true,
  ...defaultShortcuts,
  ...appearanceDefaults,
  pause: 'end' as 'now' | 'off' | 'end',
  pauseAfterReplay: true,
  resumeMs: 300,
  dualSubtitles: false,
  quickTranslate: true,
  hoverDelayMs: 300,
}

export const defaults = {
  enabled: true,
  uiTheme: 'dark' as 'dark' | 'light' | 'system',
  infoNotifications: true,
  uiLanguage: 'auto' as 'auto' | 'ru' | 'en',
  'kino.watch': true,
  'youtube.com': true,
  ...playerDefaults,
  translator: 'deepl' as TranslationProvider,
  wordTranslator: 'inherit' as WordSource,
  microsoftRegion: '',
  autoFallback: false,
  myMemoryFallback: false,
  fallbackTranslator: 'google' as TranslationProvider,
  translationRevision: '',
}
export type Settings = typeof defaults
export type PlayerSettings = typeof playerDefaults
export type SettingsSnapshot = Settings & { profiles?: Record<Site, PlayerSettings> }
export type SettingsPatch = Partial<Settings> & { profiles?: Record<Site, Partial<PlayerSettings>> }
export const playerKeys = Object.keys(playerDefaults) as (keyof PlayerSettings)[]

function playerKey(site: Site, key: keyof PlayerSettings) {
  return `player.${site}.${key}`
}

function storageKeys(platforms: readonly Site[]) {
  return [...Object.keys(defaults), ...platforms.flatMap((site) => playerKeys.map((key) => playerKey(site, key)))]
}

// Old installations have one flat set of player preferences. Keep it as a
// read-only fallback for each site until the user edits or resets that field.
function profileFor(values: Record<string, unknown>, site: Site): PlayerSettings {
  return Object.fromEntries(playerKeys.map((key) => [
    key, values[playerKey(site, key)] ?? values[key] ?? playerDefaults[key],
  ])) as PlayerSettings
}

function baseSettings(values: Record<string, unknown>): Settings {
  const keys = Object.keys(defaults) as (keyof Settings)[]
  return Object.fromEntries(keys.map((key) => [key, values[key] ?? defaults[key]])) as Settings
}

export async function readSettingsSnapshot(): Promise<SettingsSnapshot> {
  const values = await chrome.storage.local.get(storageKeys(sites))
  return { ...baseSettings(values), profiles: bySite((site) => profileFor(values, site)) }
}

// One key per field keeps independent edits from different tabs atomic.
function playerPatch(site: Site, patch: Partial<PlayerSettings>) {
  return Object.fromEntries(playerKeys.filter((key) => patch[key] !== undefined)
    .map((key) => [playerKey(site, key), patch[key]]))
}

export function savePlayerSettings(site: Site, patch: Partial<PlayerSettings>) {
  return chrome.storage.local.set(playerPatch(site, patch))
}

export function resetPlayerSettings(site: Site) {
  return savePlayerSettings(site, playerDefaults)
}

export function restoreSettings({ profiles, ...flat }: SettingsPatch) {
  // Version 1 backups and a full settings reset supply one set for both sites.
  const patch = { ...flat }
  for (const site of sites) Object.assign(patch, playerPatch(site, profiles?.[site] ?? flat))
  return chrome.storage.local.set(patch)
}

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

export function observeSettings(onChange: (settings: Settings) => void, site?: Site) {
  const keys = storageKeys(site ? [site] : [])
  let version = 0
  const read = async () => {
    if (!chrome.runtime?.id) return
    const request = ++version
    let values: Settings
    try {
      const stored = await chrome.storage.local.get(keys)
      values = baseSettings(stored)
      if (site) Object.assign(values, profileFor(stored, site))
    } catch (error) {
      if (contextInvalidated(error)) return
      throw error
    }
    if (version === request && chrome.runtime?.id) onChange(values)
  }
  const unsubscribe = observeLocalChanges((changes) => {
    if (Object.keys(changes).some((key) => keys.includes(key))) void read()
  })
  void read()
  return () => {
    ++version
    unsubscribe()
  }
}
