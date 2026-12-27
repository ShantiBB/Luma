export const providers = ['deepl', 'google', 'yandex'] as const
export type Provider = (typeof providers)[number]
export type KeyStatus = Record<Provider, boolean> & { configured: boolean }
export type KeyCommand =
  | { type: 'vault:status' | 'vault:clear-cache' | 'vault:test-yandex' }
  | { type: 'vault:save'; provider: Provider; key: string }
  | { type: 'vault:remove'; provider: Provider }
export type Input = { kind: 'word' | 'line'; language: string; text: string }
export type Failure =
  | 'missing-key'
  | 'denied'
  | 'quota'
  | 'rate'
  | 'offline'
  | 'temporary'
  | 'too-long'
  | 'unsupported'
  | 'storage'
  | 'disabled'
export type Result = { text: string; provider: Provider; cached: boolean } | { error: Failure }
export type Direction = { source: 'en' | 'ru'; target: 'en' | 'ru' }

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
