export const providers = ['deepl', 'google', 'yandex'] as const
export type Provider = (typeof providers)[number]
export const keyProviders = [...providers, 'microsoft'] as const
export type KeyProvider = (typeof keyProviders)[number]
export type KeyStatus = Record<KeyProvider, boolean> & { configured: boolean }
export type KeyCommand =
  | { type: 'vault:status' | 'vault:clear-cache' | 'vault:test-yandex' }
  | { type: 'vault:save'; provider: KeyProvider; key: string }
  | { type: 'vault:remove'; provider: KeyProvider }
export const translators = ['chrome', 'mymemory', ...providers] as const
export type TranslationProvider = (typeof translators)[number]
const allSources = [
  'inherit',
  'freedict',
  'openRussian',
  'freeDictionary',
  'microsoft',
  ...translators,
] as const
export type WordSource = (typeof allSources)[number]
export const wordSources: readonly WordSource[] = allSources.filter((source) => source !== 'mymemory')
// Old profiles can also be opened before the extension's update handler has run.
export function wordSelection(provider: TranslationProvider): Exclude<TranslationProvider, 'mymemory'>
export function wordSelection(provider: WordSource | 'dictionaryDev'): Exclude<WordSource, 'mymemory'>
export function wordSelection(provider: WordSource | 'dictionaryDev') {
  if (provider === 'dictionaryDev') return 'freedict'
  return provider === 'mymemory' ? 'chrome' : provider
}
export type Source = Exclude<WordSource, 'inherit'>
export function needsKey(value: WordSource): value is KeyProvider {
  return keyProviders.some((provider) => provider === value)
}
export type Input = { kind: 'word' | 'line'; language: string; text: string }
export type Failure =
  | 'no-entry'
  | 'missing-key'
  | 'denied'
  | 'quota'
  | 'rate'
  | 'offline'
  | LocalFailure['error']
  | 'too-long'
  | 'unsupported'
  | 'storage'
  | 'disabled'
export type Entry = { meanings: string[]; source: string }
export type Result = (
  | { text: string; provider: Source; cached: boolean; entry?: Entry }
  | { error: Failure }
) & { primaryError?: Failure; storageFull?: boolean }
export type Direction = { source: 'en' | 'ru'; target: 'en' | 'ru' }
export type LocalFailure = {
  error: 'chrome-unavailable' | 'activation' | 'preparing' | 'no-page' | 'temporary'
}
export type LocalResult = { text: string } | LocalFailure
export type LocalTranslate = (text: string, pair: Direction) => Promise<LocalResult>

export function direction(language: string): Direction | undefined {
  switch (language.trim().toLowerCase().split(/[-_]/)[0]) {
    case 'en':
    case 'eng':
      return { source: 'en', target: 'ru' }
    case 'ru':
    case 'rus':
      return { source: 'ru', target: 'en' }
  }
}
export function isInput(value: unknown): value is Input {
  if (!value || typeof value !== 'object') return false
  const { kind, text, language } = value as Partial<Input>
  return (
    (kind === 'word' || kind === 'line') &&
    typeof text === 'string' &&
    text.trim().length > 0 &&
    text.length <= (kind === 'word' ? 256 : 16384) &&
    typeof language === 'string' &&
    language.length <= 64
  )
}
