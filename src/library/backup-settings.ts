import { translators, wordSources } from '../translation/model'
import {
  appearanceRanges, defaults, playerDefaults, playerKeys, subtitleBackgrounds, subtitleFonts,
  type Settings, type SettingsPatch, type SettingsSnapshot,
} from './settings'
import { bySite, sites } from './sites'

type PortableKey = Exclude<keyof Settings, 'translationRevision'>
type Rule = (value: unknown) => boolean

const flag: Rule = (value) => typeof value === 'boolean'
const color: Rule = (value) => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value)
const integer = (min: number, max: number): Rule =>
  (value) => typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max
const choice = (...choices: string[]): Rule =>
  (value) => typeof value === 'string' && choices.includes(value)
const shortcut: Rule = (value) =>
  typeof value === 'string' &&
  (!value || /^(Ctrl\+)?(Alt\+)?(Shift\+)?(Meta\+)?([A-Z0-9]|Arrow(Left|Right|Up|Down))$/.test(value))

// Adding a setting requires an explicit decision about how to validate it.
// Neither storage revisions nor the vault are portable preferences.
const rules: Record<PortableKey, Rule> = {
  enabled: flag,
  uiTheme: choice('dark', 'light', 'system'),
  infoNotifications: flag,
  uiLanguage: choice('auto', 'ru', 'en'),
  'kino.watch': flag,
  'youtube.com': flag,
  panelOpen: flag,
  panelWidth: integer(0, 16384),
  showPhraseButtons: flag,
  previousHotkey: shortcut,
  repeatHotkey: shortcut,
  nextHotkey: shortcut,
  panelHotkey: shortcut,
  subtitleFont: choice(...subtitleFonts),
  subtitleSize: integer(...appearanceRanges.subtitleSize),
  translationSize: integer(...appearanceRanges.translationSize),
  subtitleWeight: integer(...appearanceRanges.subtitleWeight),
  translationWeight: integer(...appearanceRanges.translationWeight),
  subtitleColor: color,
  translationColor: color,
  learnColor: color,
  knownColor: color,
  subtitleBackground: choice(...subtitleBackgrounds),
  subtitleBackgroundColor: color,
  subtitleRadius: integer(...appearanceRanges.subtitleRadius),
  subtitleLineGap: integer(...appearanceRanges.subtitleLineGap),
  subtitleShadow: flag,
  subtitleAutoScale: flag,
  subtitleLocked: flag,
  subtitleBottom: integer(...appearanceRanges.subtitleBottom),
  subtitleOpacity: integer(...appearanceRanges.subtitleOpacity),
  pause: choice('end', 'now', 'off'),
  pauseAfterReplay: flag,
  resumeMs: integer(0, 5000),
  translator: choice(...translators),
  wordTranslator: choice(...wordSources),
  microsoftRegion: (value) => typeof value === 'string' && /^[a-z0-9-]{0,64}$/.test(value),
  autoFallback: flag,
  myMemoryFallback: flag,
  fallbackTranslator: choice(...translators),
  dualSubtitles: flag,
  quickTranslate: flag,
  hoverDelayMs: integer(0, 5000),
}

const portableKeys = Object.keys(rules) as PortableKey[]
const generalKeys = portableKeys.filter((key) => !Object.hasOwn(playerDefaults, key))

export function exportSettings(settings: Settings, keys: PortableKey[] = portableKeys): Partial<Settings> {
  return Object.fromEntries(keys.map((key) => {
    const value = settings[key]
    return [key, rules[key](value) ? value : defaults[key]]
  }))
}

export function exportBackupSettings(settings: SettingsSnapshot) {
  const profiles = bySite((site) => exportSettings({ ...settings, ...settings.profiles?.[site] }, playerKeys))
  return { ...exportSettings(settings, generalKeys), profiles }
}

export function importSettings(value: unknown, keys: PortableKey[] = portableKeys): Partial<Settings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-backup')
  for (const [key, item] of Object.entries(value)) {
    if (!keys.includes(key as PortableKey) || !rules[key as PortableKey](item)) throw new Error('invalid-backup')
  }
  return value
}

export function importBackupSettings(value: Record<string, unknown>, version: 1 | 2): SettingsPatch {
  if (version === 1) return importSettings(value)
  const { profiles, ...general } = value
  if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles) ||
      Object.keys(profiles).length !== sites.length) throw new Error('invalid-backup')
  const saved = profiles as Record<string, unknown>
  return {
    ...importSettings(general, generalKeys),
    profiles: bySite((site) => importSettings(saved[site], playerKeys)),
  }
}
