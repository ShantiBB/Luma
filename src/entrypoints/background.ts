import { defineBackground } from 'wxt/utils/define-background'
import { parseMarkRequest } from '../library/marks'
import { createLibrary } from '../library/phrases'
import { dataHandler } from '../library/management'
import { isLibraryRequest } from '../library/requests'
import { storageFailure } from '../library/storage-error'
import { defaults, fallbackFor, readSettingsSnapshot, type Settings } from '../library/settings'
import { siteForUrl, sites, videoSite, type Site } from '../library/sites'
import { createVault } from '../translation/vault'
import { createTranslator } from '../translation/translator'
import {
  direction,
  isInput,
  keyProviders,
  wordSelection,
  type Failure,
  type KeyCommand,
  type LocalTranslate,
} from '../translation/model'
import { toolbarIcon } from '../ui/toolbar-icon'

const retryAlarm = 'luma.pending'
const settings = async () => (await chrome.storage.local.get(defaults)) as Settings

type Player = { tabId: number; documentId: string }

// Pin the request to the original document, even if the user navigates mid-lookup.
function inPlayer(player: Player): LocalTranslate {
  return async (text, pair) => {
    try {
      const reply = await chrome.tabs.sendMessage(
        player.tabId,
        { type: 'luma:local-translate', text, pair },
        { documentId: player.documentId },
      )
      if (reply) return reply
    } catch {
      // The old document may have closed while Chrome was loading a language pack.
    }
    return { error: 'no-page' }
  }
}

const playerKey = (site: Site) => 'localPlayer:' + site

// Keep a local translation target per site. Closing YouTube must not prevent
// the saved vocabulary queue from using an open kino.watch player.
function forQueue(options: Settings, preferred?: Site): LocalTranslate {
  return async (text, pair) => {
    const order = preferred ? [preferred, ...sites.filter((site) => site !== preferred)] : sites
    const active = order.filter((site) => options[site])
    const players = await chrome.storage.session.get(active.map(playerKey))
    for (const site of active) {
      const target = players[playerKey(site)] as Player | undefined
      if (!target) continue
      const result = await inPlayer(target)(text, pair)
      if (!('error' in result) || result.error !== 'no-page') return result
    }
    return { error: 'no-page' }
  }
}

export default defineBackground(() => {
  const library = createLibrary()
  const vault = createVault()
  const translator = createTranslator(library, vault, (...args) => fetch(...args), chrome.storage.session)

  // Each queue makes progress even if the other is waiting for a provider. On a
  // worker restart an existing alarm may belong to either queue, until both run.
  const unsettled = new Set(['phrases', 'words'])
  const scheduleRetry = () => chrome.alarms.create(retryAlarm, { delayInMinutes: 5 })
  function worker(name: string, process: () => Promise<boolean>) {
    let running = false
    let again = false
    return function run() {
      if (running) {
        again = true
        return
      }
      running = true
      unsettled.add(name)
      void process()
        .then((retry) => {
          if (!retry) unsettled.delete(name)
          if (!unsettled.size) return chrome.alarms.clear(retryAlarm)
        })
        .catch(scheduleRetry)
        .finally(() => {
          running = false
          if (again) {
            again = false
            run()
          }
        })
    }
  }

  function transient(error: Failure) {
    return ['temporary', 'offline', 'rate', 'quota', 'storage'].includes(error)
  }
  const runPhrases = worker('phrases', async () => {
    // Older profiles may have jobs for unsupported tracks. Retire those via
    // the same terminal error path as any other untranslatable phrase.
    const jobs = await library.pending()
    if (!jobs.length) return false
    await scheduleRetry()
    for (const job of jobs) {
      const site = videoSite(job.videoId)
      const options = await settings()
      if (!options.enabled) return false
      if (!site || !options[site] || !(await library.isPending(job))) continue
      const input = { kind: 'line' as const, language: job.language, text: job.text }
      const result = await translator.translate(input, options, forQueue(options, site))
      if ('error' in result) {
        if (result.error === 'too-long' || result.error === 'unsupported') {
          if (await library.cancel(job))
            await chrome.storage.local.set({ phrasesRevision: crypto.randomUUID() })
          continue
        }
        return transient(result.error)
      }
      if (await library.complete(job, result.text)) {
        await chrome.storage.local.set({ phrasesRevision: crypto.randomUUID() })
      }
    }
    return false
  })

  let translating = false
  let wordRevision = 0
  const notifyWords = () => chrome.storage.local.set({ wordMarksRevision: crypto.randomUUID() })
  const runWords = worker('words', async () => {
    const revision = wordRevision
    const jobs = await library.pendingWords()
    if (!jobs.length) return false
    const options = await settings()
    if (!options.enabled || !sites.some((site) => options[site])) return false
    await scheduleRetry()
    let retry = false
    let changed = 0
    translating = true
    try {
      await notifyWords()
      // One lookup at a time. A miss can require an API or a language pack,
      // but later words may still be available in the bundled dictionaries.
      for (const job of jobs) {
        if (!(await library.isPending(job))) continue
        if (wordRevision !== revision) break
        const input = { kind: 'word' as const, language: job.language, text: job.word }
        const result = await translator.translate(input, options, forQueue(options))
        if (wordRevision !== revision) break
        if ('error' in result) {
          retry ||= transient(result.error)
        } else if (await library.completeWord(job, result.text)) {
          if (++changed % 10 === 0) await notifyWords()
        }
        // Give interactive lookups priority and avoid bursts on remote services.
        if (
          'error' in result ||
          (!result.cached && !['openRussian', 'freedict'].includes(result.provider))
        ) {
          await new Promise((resolve) => setTimeout(resolve, 200))
        }
      }
      return retry
    } finally {
      translating = false
      await notifyWords()
    }
  })

  function runQueue() {
    runPhrases()
    runWords()
  }
  globalThis.addEventListener?.('online', () => {
    translator.online()
    runQueue()
  })
  async function start() {
    runQueue()
    const { enabled, wordTranslator } = await settings()
    const current = wordSelection(wordTranslator)
    if (current !== wordTranslator) await chrome.storage.local.set({ wordTranslator: current })
    await chrome.action.setIcon({ path: toolbarIcon(enabled) })
  }
  chrome.runtime.onStartup.addListener(start)
  chrome.runtime.onInstalled.addListener(start)
  chrome.alarms.onAlarm.addListener(({ name }) => {
    if (name === retryAlarm) runQueue()
  })
  chrome.storage.local.onChanged.addListener((changes) => {
    if (changes.enabled) {
      const { newValue } = changes.enabled
      void chrome.action.setIcon({
        path: toolbarIcon(typeof newValue === 'boolean' ? newValue : defaults.enabled),
      })
    }
    const reset = ['enabled', 'translator', 'autoFallback', 'fallbackTranslator', 'myMemoryFallback'].some(
      (key) => key in changes,
    )
    if (reset || sites.some((site) => site in changes)) {
      // Changing one site's switch must not cancel lookups in the other.
      wordRevision++
      if (reset) void translator.invalidate()
      runQueue()
    } else if (changes.wordTranslator || changes.microsoftRegion) {
      wordRevision++
      runWords()
    }
  })

  async function manage(msg: KeyCommand) {
    if (msg.type === 'vault:status') return { status: await vault.status() }
    if (msg.type === 'vault:test-yandex') {
      const result = await translator.testYandex()
      if ('ok' in result) {
        const options = await settings()
        if (
          options.translator === 'yandex' ||
          options.wordTranslator === 'yandex' ||
          (options.autoFallback && fallbackFor(options) === 'yandex')
        ) {
          await chrome.storage.local.set({ translationRevision: crypto.randomUUID() })
          runQueue()
        }
      }
      return result
    }
    switch (msg.type) {
      case 'vault:remove':
      case 'vault:save':
        if (!keyProviders.includes(msg.provider)) return { error: 'unsupported' }
        if (msg.type === 'vault:save') {
          if (typeof msg.key !== 'string' || !msg.key.trim()) return { error: 'missing-key' }
          await vault.save(msg.provider, msg.key)
        } else {
          await vault.remove(msg.provider)
        }
        wordRevision++
        await translator.invalidate(msg.provider)
        break
      case 'vault:clear-cache':
        await translator.invalidate()
        await library.clearCache()
        break
      default:
        return { error: 'storage' }
    }
    await chrome.storage.local.set({ translationRevision: crypto.randomUUID() })
    if (msg.type !== 'vault:clear-cache') runQueue()
    return { status: await vault.status() }
  }

  async function manageMarks(message: unknown, site: Site) {
    const request = parseMarkRequest(message, site)
    if (!request) return { error: true }
    if (request.type === 'marks:read') {
      return { marks: await library.readMarks(request.language, request.words) }
    }
    if (request.type === 'marks:list') {
      const words = await library.readSavedWords(request.language)
      return { words, translating: translating && words.some((word) => !word.cancelled && !word.translation?.trim()) }
    }
    if (request.type === 'marks:example') {
      const { language, word, action, example, translation } = request
      const result = await library.updateExample(language, word, action, example, translation)
      if (result.changed) await notifyWords()
      return { saved: result.saved }
    }
    const pending = await library.setMark(request.language, request.word, request.status, request)
    if (pending) runWords()
    await notifyWords()
    return { ok: true }
  }

  const manageData = dataHandler({
    library, vault, getSettings: readSettingsSnapshot, resume: runQueue,
    invalidate: async (keys) => {
      wordRevision++
      await translator.invalidate(keys)
    },
  })
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !sender.url || typeof message?.type !== 'string') return
    const options = sender.url.split('#')[0] === chrome.runtime.getURL('options.html')
    if (options && message.type.startsWith('data:')) {
      manageData(message).then(reply)
      return true
    }
    if ((options || sender.url === chrome.runtime.getURL('popup.html')) && message.type.startsWith('vault:')) {
      manage(message).then(reply, () => reply({ error: 'storage' }))
      return true
    }
    const site = siteForUrl(sender.url)
    if (!site || !sender.tab || (sender.frameId !== undefined && sender.frameId !== 0)) return
    if (message.type === 'marks:retry') {
      const source = typeof message.language === 'string' && direction(message.language)?.source
      const job = source && typeof message.word === 'string' && message.word.length <= 256
        ? library.retryWord(source, message.word)
        : message.word === undefined ? library.retryWords() : undefined
      if (!job) return
      job.then(async () => {
        await notifyWords()
        runWords()
        reply({ ok: true })
      }).catch((error) => reply({ error: storageFailure(error) }))
      return true
    }
    if (message.type.startsWith('marks:')) {
      manageMarks(message, site).then(reply, (error) => reply({ error: storageFailure(error) }))
      return true
    }
    if (sender.tab.id === undefined || !sender.documentId) return
    if (message.type === 'luma:site-icon' && typeof message.enabled === 'boolean') {
      // The tab can close while Chrome loads the icon.
      chrome.action.setIcon({ tabId: sender.tab.id, path: toolbarIcon(message.enabled) }).then(
        () => reply(true),
        () => reply(false),
      )
      return true
    }
    const player = { tabId: sender.tab.id, documentId: sender.documentId }
    const rememberPlayer = () => chrome.storage.session.set({ [playerKey(site)]: player })
    if (message.type === 'luma:local-ready') {
      rememberPlayer().then(
        () => {
          runQueue()
          reply(true)
        },
        () => reply(false),
      )
      return true
    }
    const more = message.type === 'luma:meanings' && message.input?.kind === 'word'
    if ((message.type === 'luma:translate' || more) && isInput(message.input)) {
      const input = message.input
      settings()
        .then((options) => {
          if (!options[site]) return { error: 'disabled' as const }
          if (message.cacheOnly === true) return translator.cachedLine(input, options)
          return translator.translate(
            input,
            more ? { ...options, wordTranslator: 'freeDictionary' } : options,
            inPlayer(player),
            more,
          )
        })
        .then(reply, () => reply({ error: 'storage' }))
      return true
    }
    if (!isLibraryRequest(message, site)) return
    const { videoId } = message
    if (message.type === 'phrases:retry') {
      library.retryPhrase(videoId, message.startMs, message.endMs).then(async () => {
        await rememberPlayer()
        await chrome.storage.local.set({ phrasesRevision: crypto.randomUUID() })
        reply({ phrases: await library.list(videoId) })
        runPhrases()
      }).catch((error) => reply({ error: storageFailure(error) }))
      return true
    }
    const result =
      message.type === 'phrases:list'
        ? library.list(videoId)
        : library.toggle(videoId, message.language, message.cue)
    result.then(
      (phrases) => {
        reply({ phrases })
        if (message.type === 'phrases:toggle') {
          void rememberPlayer().then(runPhrases, runPhrases)
        }
      },
      (error) => reply({ error: storageFailure(error) }),
    )
    return true
  })
})
