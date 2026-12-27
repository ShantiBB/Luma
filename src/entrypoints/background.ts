import { toolbarIcon } from '../ui/toolbar-icon'
import { defineBackground } from 'wxt/utils/define-background'
import { parseMarkRequest } from '../library/marks'
import { createLibrary } from '../library/phrases'
import { isLibraryRequest } from '../library/requests'
import { defaults, type Settings } from '../library/settings'
import { createVault } from '../translation/vault'
import { createTranslator } from '../translation/translator'
import { direction, isInput } from '../translation/model'

const retryAlarm = 'luma.pending'
const settings = async () => (await chrome.storage.local.get(defaults)) as Settings

export default defineBackground(() => {
  const library = createLibrary()
  const vault = createVault()
  const translator = createTranslator(library, vault, (...args) => fetch(...args), chrome.storage.session)

  // Keep the queue durable if Chrome suspends the worker between two requests.
  // Active lookups never have to wait behind a batch of saved phrases.
  let running = false,
    again = false
  async function drain() {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      const jobs = (await library.pending()).filter((job) => direction(job.language))
      if (!jobs.length) {
        await chrome.alarms.clear(retryAlarm)
        return
      }
      await chrome.alarms.create(retryAlarm, { delayInMinutes: 5 })
      for (const job of jobs) {
        const input = { kind: 'line' as const, language: job.language, text: job.text }
        const result = await translator.translate(input, await settings())
        if ('error' in result) {
          if (['locked', 'missing-key', 'denied', 'disabled'].includes(result.error))
            await chrome.alarms.clear(retryAlarm)
          return
        }
        if (await library.complete(job, result.text)) {
          await chrome.storage.local.set({ phrasesRevision: crypto.randomUUID() })
        }
      }
      await chrome.alarms.clear(retryAlarm)
    } finally {
      running = false
      if (again) {
        again = false
        runQueue()
      }
    }
  }
  function runQueue() {
    void drain().catch(() => chrome.alarms.create(retryAlarm, { delayInMinutes: 5 }))
  }
  async function start() {
    runQueue()
    const { enabled } = await settings()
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
    if (['enabled', 'kino.watch', 'translator', 'autoFallback'].some((k) => k in changes)) {
      void translator.invalidate()
      runQueue()
    }
  })

  async function manage(msg: {
    type: string
    password?: string
    keys?: { deepl?: string; google?: string }
  }) {
    if (msg.type === 'vault:status') return { status: await vault.status() }
    // Queue the lock before awaiting anything. No new call may reuse the old session.
    switch (msg.type) {
      case 'vault:lock':
        await Promise.all([vault.lock(), translator.invalidate()])
        break
      case 'vault:reset':
        await Promise.all([vault.reset(), translator.invalidate(true)])
        break
      case 'vault:unlock':
        await vault.unlock(msg.password ?? '')
        break
      case 'vault:save':
        await vault.save(msg.password ?? '', msg.keys ?? {})
        await translator.invalidate(true)
        break
      case 'vault:clear-cache':
        await translator.invalidate()
        await library.clearCache()
        break
      default:
        return { error: 'storage' }
    }
    await chrome.storage.local.set({ translationRevision: crypto.randomUUID() })
    if (msg.type === 'vault:unlock' || msg.type === 'vault:save') runQueue()
    return { status: await vault.status() }
  }

  async function manageMarks(message: unknown) {
    const request = parseMarkRequest(message)
    if (!request) return { error: true }
    if (request.type === 'marks:read') {
      return { marks: await library.readMarks(request.language, request.words) }
    }
    await library.setMark(request.language, request.word, request.status)
    await chrome.storage.local.set({ wordMarksRevision: crypto.randomUUID() })
    return { ok: true }
  }

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (sender.id !== chrome.runtime.id || !sender.url || typeof message?.type !== 'string') return
    if (sender.url === chrome.runtime.getURL('popup.html') && message.type.startsWith('vault:')) {
      manage(message).then(reply, (e) =>
        reply({ error: ['password', 'missing-key'].includes(e?.message) ? e.message : 'storage' }),
      )
      return true
    }
    if (!sender.tab || new URL(sender.url).origin !== 'https://kino.watch') return
    if (sender.tab.id !== undefined && message.type === 'luma:site-icon' && typeof message.enabled === 'boolean') {
      // The tab can close while Chrome loads the icon.
      chrome.action.setIcon({ tabId: sender.tab.id, path: toolbarIcon(message.enabled) }).then(
        () => reply(true),
        () => reply(false),
      )
      return true
    }
    if (message.type === 'luma:translate' && isInput(message.input)) {
      const input = message.input
      settings()
        .then((options) => translator.translate(input, options))
        .then(reply, () => reply({ error: 'storage' }))
      return true
    }
    if (message.type === 'marks:read' || message.type === 'marks:set') {
      manageMarks(message).then(reply, () => reply({ error: true }))
      return true
    }
    if (!isLibraryRequest(message)) return
    const { videoId } = message
    const result =
      message.type === 'phrases:list'
        ? library.list(videoId)
        : library.toggle(videoId, message.language, message.cue)
    result.then(
      (phrases) => {
        reply({ phrases })
        if (message.type === 'phrases:toggle') runQueue()
      },
      () => reply({ error: true }),
    )
    return true
  })
})
