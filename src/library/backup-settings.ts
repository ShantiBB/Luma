import { translators, wordSources } from '../translation/model'
import { defaults, type Settings } from './settings'

type PortableKey = Exclude<keyof Settings, 'translationRevision'>
type Rule = (value: unknown) => boolean

const flag: Rule = (value) => typeof value === 'boolean'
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
  subtitleSize: integer(12, 96),
  translationSize: integer(10, 96),
  subtitleAutoScale: flag,
  subtitleLocked: flag,
  subtitleBottom: integer(0, 90),
  subtitleOpacity: integer(0, 100),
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

export function exportSettings(settings: Settings): Partial<Settings> {
  const keys = Object.keys(rules) as PortableKey[]
  return Object.fromEntries(keys.map((key) => {
    const value = settings[key]
    return [key, rules[key](value) ? value : defaults[key]]
  }))
}

export function importSettings(value: unknown): Partial<Settings> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('invalid-backup')
  for (const [key, item] of Object.entries(value)) {
    if (!Object.hasOwn(rules, key) || !rules[key as PortableKey](item)) throw new Error('invalid-backup')
  }
  return value
}
