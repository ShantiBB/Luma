import { defineBackground } from 'wxt/utils/define-background'
import { parseMarkRequest } from '../library/marks'
import { createLibrary } from '../library/phrases'
import { isLibraryRequest } from '../library/requests'
import { defaults, fallbackFor, type Settings } from '../library/settings'
import { createVault } from '../translation/vault'
import { createTranslator } from '../translation/translator'
import { direction, isInput, providers, type KeyCommand, type LocalTranslate } from '../translation/model'
import { toolbarIcon } from '../ui/toolbar-icon'

const retryAlarm = 'luma.pending'
const settings = async () => (await chrome.storage.local.get(defaults)) as Settings

type Player = { tabId: number; documentId: string }

// Pin the request to the original document, even if the user navigates mid-lookup.
function inPlayer(player?: Player): LocalTranslate {
  return async (text, pair) => {
    try {
      const target =
        player ?? ((await chrome.storage.session.get('localPlayer')).localPlayer as Player | undefined)
      if (target) {
        const reply = await chrome.tabs.sendMessage(
          target.tabId,
          { type: 'luma:local-translate', text, pair },
          { documentId: target.documentId },
        )
        if (reply) return reply
      }
    } catch {
      // The old document may have closed while Chrome was loading a language pack.
    }
    return { error: 'no-page' }
  }
}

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
        const result = await translator.translate(input, await settings(), inPlayer())
        if ('error' in result) {
          if (result.error === 'too-long') continue
          if (
            [
              'missing-key',
              'denied',
              'disabled',
              'no-page',
              'activation',
              'preparing',
              'chrome-unavailable',
            ].includes(result.error)
          )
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
    if (
      [
        'enabled',
        'kino.watch',
        'translator',
        'autoFallback',
        'fallbackTranslator',
        'myMemoryFallback',
      ].some((k) => k in changes)
    ) {
      void translator.invalidate()
      runQueue()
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
        if (!providers.includes(msg.provider)) return { error: 'unsupported' }
        if (msg.type === 'vault:save') {
          if (typeof msg.key !== 'string' || !msg.key.trim()) return { error: 'missing-key' }
          await vault.save(msg.provider, msg.key)
        } else {
          await vault.remove(msg.provider)
        }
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
    if (msg.type !== 'vault:clear-cache') runQueue()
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
      manage(message).then(reply, () => reply({ error: 'storage' }))
      return true
    }
    if (!sender.tab || new URL(sender.url).origin !== 'https://kino.watch') return
    if (message.type === 'marks:read' || message.type === 'marks:set') {
      manageMarks(message).then(reply, () => reply({ error: true }))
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
    if (message.type === 'luma:local-ready') {
      chrome.storage.session.set({ localPlayer: player }).then(
        () => {
          runQueue()
          reply(true)
        },
        () => reply(false),
      )
      return true
    }
    if (message.type === 'luma:translate' && isInput(message.input)) {
      const input = message.input
      settings()
        .then((options) => translator.translate(input, options, inPlayer(player)))
        .then(reply, () => reply({ error: 'storage' }))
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
        if (message.type === 'phrases:toggle') {
          void chrome.storage.session.set({ localPlayer: player }).then(runQueue, runQueue)
        }
      },
      () => reply({ error: true }),
    )
    return true
  })
})
