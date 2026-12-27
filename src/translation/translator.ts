import type { createLibrary } from '../library/phrases'
import { fallbackFor, translationSettings, type Settings } from '../library/settings'
import {
  direction,
  isInput,
  providers,
  translators,
  needsKey,
  type Failure,
  type Input,
  type LocalTranslate,
  type Provider,
  type Result,
  type TranslationProvider,
} from './model'
import { requestTranslation } from './providers'
import { requestMyMemory } from './mymemory'

interface Keys {
  get(provider: Provider): Promise<string | undefined>
  status(): Promise<{ configured: boolean }>
}

type Cooldown = { error: Failure; until: number }
const noPage: LocalTranslate = async () => ({ error: 'no-page' })
export function createTranslator(
  library: ReturnType<typeof createLibrary>,
  vault: Keys,
  http: typeof fetch = fetch,
  state?: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>,
) {
  const flights = new Map<string, Promise<Result>>()
  const cooldowns = new Map<TranslationProvider, Cooldown>()
  let lifetime = new AbortController()

  async function clearCooldown(provider: TranslationProvider) {
    cooldowns.delete(provider)
    await state?.remove('luma.retry.' + provider)
  }

  function lookup(
    input: Input,
    provider: TranslationProvider,
    signal: AbortSignal,
    local: LocalTranslate = noPage,
  ): Promise<Result> {
    const pair = direction(input.language)!
    const text = input.text.trim()
    const id = JSON.stringify([provider, pair.source, pair.target, input.kind, text])
    const ongoing = flights.get(id)
    if (ongoing) return ongoing
    async function remote(provider: Provider | 'mymemory'): Promise<{ text: string } | { error: Failure }> {
      let key = ''
      if (provider !== 'mymemory') {
        key = (await vault.get(provider)) ?? ''
        if (!key) return { error: 'missing-key' }
      }
      const stateKey = 'luma.retry.' + provider
      const until =
        cooldowns.get(provider) ?? ((await state?.get(stateKey))?.[stateKey] as Cooldown | undefined)
      if (until && until.until > Date.now()) return { error: until.error }
      if (signal.aborted) return { error: 'disabled' }
      // Reserve before sending. A timeout does not imply the server did not bill this request.
      if (provider === 'google' && !(await library.reserveGoogle([...text].length)))
        return { error: 'quota' }
      if (signal.aborted) return { error: 'disabled' }
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(10000)])
      const result =
        provider === 'mymemory'
          ? await requestMyMemory(text, pair, timeout, http)
          : await requestTranslation(provider, key, text, pair, timeout, http)
      if (signal.aborted) return { error: 'disabled' }
      if ('error' in result) {
        if (result.wait) {
          const entry = { error: result.error, until: Date.now() + result.wait }
          cooldowns.set(provider, entry)
          await state?.set({ [stateKey]: entry })
        }
        return { error: result.error }
      }
      if (until) await clearCooldown(provider)
      return result
    }

    async function run(): Promise<Result> {
      const cached = await library.cached(id)
      if (signal.aborted) return { error: 'disabled' }
      if (cached) return { text: cached, provider, cached: true }
      const result = provider === 'chrome' ? await local(text, pair) : await remote(provider)
      if (signal.aborted) return { error: 'disabled' }
      if ('error' in result) return result
      await library.cache(id, result.text)
      return { text: result.text, provider, cached: false }
    }
    const pending = run().finally(() => {
      if (flights.get(id) === pending) flights.delete(id)
    })
    flights.set(id, pending)
    return pending
  }

  return {
    async invalidate(clearCooldowns = false) {
      lifetime.abort()
      lifetime = new AbortController()
      flights.clear()
      if (clearCooldowns) {
        for (const provider of providers) cooldowns.delete(provider)
        await state?.remove(providers.map((provider) => 'luma.retry.' + provider))
      }
    },
    // The explicit popup check must exercise this key, even after a permission change.
    async testYandex(): Promise<{ ok: true } | { error: Failure }> {
      const signal = lifetime.signal
      const key = await vault.get('yandex')
      if (!key) return { error: 'missing-key' }
      if (signal.aborted) return { error: 'disabled' }
      const result = await requestTranslation(
        'yandex',
        key,
        'hello',
        { source: 'en', target: 'ru' },
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        http,
      )
      if (signal.aborted) return { error: 'disabled' }
      if ('error' in result) return { error: result.error }
      await clearCooldown('yandex')
      return { ok: true }
    },
    async translate(input: Input, settings: Settings, local?: LocalTranslate): Promise<Result> {
      if (!settings.enabled || !settings['kino.watch']) return { error: 'disabled' }
      if (!isInput(input) || !direction(input.language)) return { error: 'unsupported' }
      try {
        const signal = lifetime.signal
        if (!translators.includes(settings.translator)) return { error: 'unsupported' }
        const options = needsKey(settings.translator)
          ? translationSettings(settings, (await vault.status()).configured)
          : settings
        if (signal.aborted) return { error: 'disabled' }
        const primary = await lookup(input, options.translator, signal, local)
        if (!('error' in primary) || signal.aborted || !options.autoFallback) return primary
        if (options.translator === 'chrome' && !['chrome-unavailable', 'temporary'].includes(primary.error))
          return primary
        const secondary = await lookup(input, fallbackFor(options), signal, local)
        if ('error' in secondary && secondary.error === 'missing-key') return primary
        return secondary
      } catch {
        return { error: 'storage' }
      }
    },
  }
}
