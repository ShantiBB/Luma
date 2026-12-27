export const providers = ['deepl', 'google', 'yandex'] as const
export type Provider = (typeof providers)[number]
export type KeyStatus = Record<Provider, boolean> & { configured: boolean }
export type KeyCommand =
  | { type: 'vault:status' | 'vault:clear-cache' | 'vault:test-yandex' }
  | { type: 'vault:save'; provider: Provider; key: string }
  | { type: 'vault:remove'; provider: Provider }
export const translators = ['chrome', 'mymemory', ...providers] as const
export type TranslationProvider = (typeof translators)[number]
export function needsKey(value: TranslationProvider): value is Provider {
  return value !== 'chrome' && value !== 'mymemory'
}
export type Input = { kind: 'word' | 'line'; language: string; text: string }
export type Failure =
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
export type Result = { text: string; provider: TranslationProvider; cached: boolean } | { error: Failure }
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
