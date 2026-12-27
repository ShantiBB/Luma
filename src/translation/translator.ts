import type { createLibrary } from '../library/phrases'
import { fallbackFor, type Settings } from '../library/settings'
import { providers, direction, isInput, type Failure, type Input, type Provider, type Result } from './model'
import { requestTranslation } from './providers'

interface Keys {
  get(provider: Provider): Promise<string | undefined>
  status(): Promise<{ configured: boolean; unlocked: boolean }>
}

type Cooldown = { error: Failure; until: number }
export function createTranslator(
  library: ReturnType<typeof createLibrary>,
  vault: Keys,
  http: typeof fetch = fetch,
  state?: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>,
) {
  const flights = new Map<string, Promise<Result>>()
  const cooldowns = new Map<Provider, Cooldown>()
  let lifetime = new AbortController()

  async function clearCooldown(provider: Provider) {
    cooldowns.delete(provider)
    await state?.remove('luma.retry.' + provider)
  }

  function lookup(input: Input, provider: Provider, signal: AbortSignal): Promise<Result> {
    const pair = direction(input.language)!
    const text = input.text.trim()
    const id = JSON.stringify([provider, pair.source, pair.target, input.kind, text])
    const ongoing = flights.get(id)
    if (ongoing) return ongoing
    async function run(): Promise<Result> {
      const cached = await library.cached(id)
      if (cached) return { text: cached, provider, cached: true }
      if (signal.aborted) return { error: 'disabled' }
      const key = await vault.get(provider)
      if (!key) {
        const { configured, unlocked } = await vault.status()
        return { error: configured && !unlocked ? 'locked' : 'missing-key' }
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
      const result = await requestTranslation(
        provider,
        key,
        text,
        pair,
        AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        http,
      )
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
    async translate(input: Input, settings: Settings): Promise<Result> {
      if (!settings.enabled || !settings['kino.watch']) return { error: 'disabled' }
      if (!isInput(input) || !direction(input.language)) return { error: 'unsupported' }
      try {
        const signal = lifetime.signal
        const primary = await lookup(input, settings.translator, signal)
        if (!('error' in primary) || signal.aborted || !settings.autoFallback) return primary
        const other = fallbackFor(settings)
        const secondary = await lookup(input, other, signal)
        if ('error' in secondary && (secondary.error === 'missing-key' || secondary.error === 'locked'))
          return primary
        return secondary
      } catch {
        return { error: 'storage' }
      }
    },
  }
}
