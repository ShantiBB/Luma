import type { createLibrary } from '../library/phrases'
import { storageFailure } from '../library/storage-error'
import { fallbackFor, translationSettings, type Settings } from '../library/settings'
import {
  direction,
  isInput,
  keyProviders,
  translators,
  needsKey,
  type Failure,
  type Input,
  type LocalTranslate,
  type KeyProvider,
  type Result,
  wordSources,
  wordSelection,
  type Source,
  type Entry,
} from './model'
import { requestTranslation } from './providers'
import { requestMyMemory } from './mymemory'
import { requestEntry, microsoftEntry } from './dictionaries'
import { offlineEntry } from './offline'
import { token, wordKey } from '../library/marks'

interface Keys {
  get(provider: KeyProvider): Promise<string | undefined>
  status(): Promise<{ configured: boolean }>
}

type Cooldown = { error: Failure; until: number }
function cacheId(input: Input, provider: Source, text: string) {
  const pair = direction(input.language)!
  // Older dictionary entries may contain inflection notes or broken markup.
  const source = provider === 'freeDictionary' ? provider + ':v2' : provider
  return JSON.stringify([source, pair.source, pair.target, input.kind, text])
}

const noPage: LocalTranslate = async () => ({ error: 'no-page' })
export function createTranslator(
  library: ReturnType<typeof createLibrary>,
  vault: Keys,
  http: typeof fetch = fetch,
  state?: Pick<chrome.storage.StorageArea, 'get' | 'set' | 'remove'>,
) {
  const flights = new Map<string, Promise<Result>>()
  // Avoid repeating a dictionary miss when reopening the same subtitle.
  const misses = new Set<string>()
  const cooldowns = new Map<Source, Cooldown>()
  let lifetime = new AbortController()
  let unreachableUntil = 0

  function offline() {
    // A transport failure can precede Chrome's offline event. Once Chrome has
    // observed the outage, trust its next online indication immediately.
    if (globalThis.navigator?.onLine === false) {
      unreachableUntil = 0
      return true
    }
    return Date.now() < unreachableUntil
  }

  async function clearCooldown(provider: Source) {
    cooldowns.delete(provider)
    await state?.remove('luma.retry.' + provider)
  }

  async function cooldown(provider: Source) {
    const key = 'luma.retry.' + provider
    return cooldowns.get(provider) ?? ((await state?.get(key))?.[key] as Cooldown | undefined)
  }

  async function resolveSettings(settings: Settings) {
    return needsKey(settings.translator)
      ? translationSettings(settings, (await vault.status()).configured)
      : settings
  }

  function lookup(
    input: Input,
    provider: Source,
    signal: AbortSignal,
    local: LocalTranslate = noPage,
    region = '',
  ): Promise<Result> {
    const pair = direction(input.language)!
    const dictionary = !translators.some((value) => value === provider)
    const text = dictionary ? token(input.text) : input.text.trim()
    if (!text) return Promise.resolve({ error: 'unsupported' })
    const id = cacheId(input, provider, text)
    const ongoing = flights.get(id)
    if (ongoing) return ongoing
    async function remote(
      provider: Exclude<Source, 'chrome' | 'freedict' | 'openRussian'>,
      text: string,
    ): Promise<{ text: string } | { entry: Entry } | { error: Failure }> {
      let key = ''
      if (needsKey(provider)) {
        key = (await vault.get(provider)) ?? ''
        if (!key) return { error: 'missing-key' }
      }
      const until = await cooldown(provider)
      if (until && until.until > Date.now()) return { error: until.error }
      if (signal.aborted) return { error: 'disabled' }
      if (misses.has(id)) return { error: 'no-entry' }
      // Reserve before sending. A timeout does not imply the server did not bill this request.
      if (provider === 'google' && !(await library.reserveGoogle([...text].length)))
        return { error: 'quota' }
      if (signal.aborted) return { error: 'disabled' }
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(10000)])
      const result =
        provider === 'microsoft'
          ? await microsoftEntry(text, pair, key, region, timeout, http)
          : provider === 'freeDictionary'
            ? await requestEntry(text, pair, timeout, http)
            : provider === 'mymemory'
              ? await requestMyMemory(text, pair, timeout, http)
              : await requestTranslation(provider, key, text, pair, timeout, http)
      if (signal.aborted) return { error: 'disabled' }
      if ('error' in result) {
        if (result.error === 'offline' && globalThis.navigator?.onLine !== false)
          unreachableUntil = Date.now() + 300_000
        const wait = result.wait ?? (result.error === 'temporary' ? 300_000 : 0)
        if (wait) {
          const entry = { error: result.error, until: Date.now() + wait }
          cooldowns.set(provider, entry)
          await state?.set({ ['luma.retry.' + provider]: entry })
        }
        return { error: result.error }
      }
      if (until) await clearCooldown(provider)
      return result
    }

    async function run(text: string): Promise<Result> {
      if (provider === 'freedict' || provider === 'openRussian') {
        const found = await offlineEntry(provider, text, pair)
        if (signal.aborted) return { error: 'disabled' }
        if ('error' in found) return found
        return { text: found.entry.meanings[0]!, entry: found.entry, provider, cached: false }
      }
      const cached = await library.cached(id)
      if (signal.aborted) return { error: 'disabled' }
      if (cached) {
        if (!dictionary) return { text: cached, provider, cached: true }
        const entry: Entry = JSON.parse(cached)
        return { text: entry.meanings[0]!, entry, provider, cached: true }
      }
      if (offline()) return { error: 'offline' }
      const result = provider === 'chrome' ? await local(text, pair) : await remote(provider, text)
      if (signal.aborted) return { error: 'disabled' }
      if ('error' in result) {
        if (result.error === 'no-entry') {
          if (misses.size >= 256) misses.delete(misses.values().next().value!)
          misses.add(id)
        }
        return result
      }
      const translated = 'entry' in result
        ? { text: result.entry.meanings[0]!, entry: result.entry, provider, cached: false }
        : { text: result.text, provider, cached: false }
      try {
        await library.cache(id, 'entry' in result ? JSON.stringify(result.entry) : result.text)
      } catch (error) {
        if (storageFailure(error) !== 'space') throw error
        return { ...translated, storageFull: true }
      }
      return translated
    }
    const pending = run(text).finally(() => {
      if (flights.get(id) === pending) flights.delete(id)
    })
    flights.set(id, pending)
    return pending
  }

  return {
    async cachedLine(input: Input, settings: Settings): Promise<Result | undefined> {
      if (!settings.enabled || !isInput(input) || input.kind !== 'line' || !direction(input.language)) return
      const options = await resolveSettings(settings)
      const provider = options.translator
      const text = await library.cached(cacheId(input, provider, input.text.trim()))
      if (text) return { text, provider, cached: true }
      if (!options.autoFallback) return
      const pause = await cooldown(provider)
      const disconnected = offline()
      if (!disconnected && (pause?.until ?? 0) <= Date.now()) return
      const backup = fallbackFor(options)
      const cached = await library.cached(cacheId(input, backup, input.text.trim()))
      if (cached) return { text: cached, provider: backup, cached: true, primaryError: disconnected ? 'offline' : pause?.error }
    },
    online() {
      unreachableUntil = 0
    },
    async invalidate(changedKeys: boolean | KeyProvider = false) {
      lifetime.abort()
      lifetime = new AbortController()
      flights.clear()
      misses.clear()
      if (changedKeys) {
        const providers = changedKeys === true ? keyProviders : [changedKeys]
        for (const provider of providers) cooldowns.delete(provider)
        await state?.remove(providers.map((provider) => 'luma.retry.' + provider))
      }
    },
    // The explicit popup check must exercise this key, even after a permission change.
    async testYandex(): Promise<{ ok: true } | { error: Failure }> {
      const signal = lifetime.signal
      if (offline()) return { error: 'offline' }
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
    async translate(
      input: Input,
      settings: Settings,
      local?: LocalTranslate,
      more = false,
    ): Promise<Result> {
      if (!settings.enabled) return { error: 'disabled' }
      if (!isInput(input) || !direction(input.language)) return { error: 'unsupported' }
      try {
        const signal = lifetime.signal
        if (input.kind === 'word') {
          const selected = wordSelection(settings.wordTranslator)
          if (!wordSources.includes(selected)) return { error: 'unsupported' }
          const sources: Source[] = selected === 'inherit' ? ['openRussian', 'freedict'] : [selected]
          for (const source of sources) {
            const result = await lookup(input, source, signal, local, settings.microsoftRegion)
            if (signal.aborted) return { error: 'disabled' }
            if (more || !('error' in result) || result.error !== 'no-entry') return result
          }
        }
        if (!translators.includes(settings.translator)) return { error: 'unsupported' }
        const options = await resolveSettings(settings)
        if (signal.aborted) return { error: 'disabled' }
        // After a dictionary miss, skip the line fallback and never send words to MyMemory.
        if (input.kind === 'word') {
          const primary = wordSelection(options.translator)
          if (primary !== 'chrome') {
            const translated = await lookup(input, primary, signal, local)
            if (signal.aborted) return { error: 'disabled' }
            if ('text' in translated && wordKey(translated.text) !== wordKey(input.text)) return translated
            if ('error' in translated && ['denied', 'missing-key'].includes(translated.error)) {
              const backup = await lookup(input, 'chrome', signal, local)
              return { ...backup, primaryError: translated.error }
            }
          }
          return await lookup(input, 'chrome', signal, local)
        }
        const primary = await lookup(input, options.translator, signal, local)
        if (!('error' in primary) || signal.aborted || !options.autoFallback) return primary
        if (options.translator === 'chrome' && !['chrome-unavailable', 'temporary', 'offline'].includes(primary.error))
          return primary
        const secondary = await lookup(input, fallbackFor(options), signal, local)
        if ('error' in secondary && secondary.error === 'missing-key') return primary
        if ('error' in secondary && !['denied', 'missing-key'].includes(primary.error)) return secondary
        return { ...secondary, primaryError: primary.error }
      } catch (error) {
        return storageFailure(error) === 'space' ? { error: 'storage', storageFull: true } : { error: 'storage' }
      }
    },
  }
}
