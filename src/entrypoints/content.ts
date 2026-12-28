import { defineContentScript } from 'wxt/utils/define-content-script'
import { ContentScriptContext } from 'wxt/utils/content-script-context'
import { kinoWatch } from '../platforms/kino-watch'
import { youtube } from '../platforms/youtube'
import { setTrackActivity } from '../platforms/bridge'
import { siteForUrl } from '../library/sites'
import { createSession, type Session } from '../session/session'
import { observeSettings, type Settings } from '../library/settings'
import { requestPhrases } from '../library/requests'
import { withLiveContext } from '../library/local-changes'
import { setUiLanguage } from '../locales'
import { mountPlayer } from '../ui/mount'
import { mountControls } from '../ui/controls'
import { createChromeTranslator } from '../translation/chrome'
import { direction } from '../translation/model'

export default defineContentScript({
  matches: ['https://kino.watch/*', 'https://www.youtube.com/*'],
  main(ctx) {
    const site = siteForUrl(location.href)
    if (!site) return
    const adapter = site === youtube.id ? youtube : kinoWatch
    let current: { session: Session; lifetime: ContentScriptContext; source: string } | undefined
    let controls: ReturnType<typeof mountControls> | undefined
    let settings: Settings
    let checkTimer: number | undefined
    let stopObserving: (() => void) | undefined
    let local: ReturnType<typeof createChromeTranslator> | undefined
    let waitingForClick = false

    function resumeQueue() {
      if (current && !ctx.isInvalid)
        void chrome.runtime.sendMessage({ type: 'luma:local-ready' }).catch(() => {})
    }

    function retryTranslations() {
      if (!current || ctx.isInvalid) return
      current.session.configure({ ...settings, translationRevision: crypto.randomUUID() })
      resumeQueue()
    }

    function activate(event: Event) {
      if (!waitingForClick || !event.isTrusted) return
      waitingForClick = false
      retryTranslations()
    }
    // The player isolates bubbling events at the Shadow DOM boundary.
    ctx.addEventListener(window, 'click', activate, { capture: true })
    ctx.addEventListener(window, 'keydown', activate, { capture: true })

    function stop() {
      if (!current) return
      // Discard any owned pause before unmounting a speaking button.
      current.session.dispose()
      current.lifetime.abort()
      current = undefined
    }

    function deactivate() {
      local?.dispose()
      local = undefined
      waitingForClick = false
      stop()
    }

    async function toggleSite(enabled: boolean) {
      if (ctx.isInvalid || !chrome.runtime?.id) return
      await chrome.storage.local.set({ [adapter.id]: enabled })
    }

    function check() {
      if (ctx.isInvalid || !settings.enabled) return
      const target = adapter.find()
      const changed = controls?.player !== target?.player || controls?.layoutRoot !== target?.layoutRoot
      if (!stopObserving || changed) {
        stopObserving?.()
        stopObserving = adapter.observe(target?.player, check)
      }
      // The toolbar switch must outlive the subtitle session so it can turn it back on.
      if (changed) {
        controls?.dispose()
        controls =
          target && adapter.placeControls
            ? mountControls(target, adapter.placeControls, toggleSite)
            : undefined
      }
      if (!target || !settings[adapter.id]) {
        deactivate()
        controls?.sync(null)
        return
      }
      if (
        current &&
        target.player === current.session.target.player &&
        target.layoutRoot === current.session.target.layoutRoot &&
        target.video === current.session.target.video &&
        target.videoId === current.session.target.videoId &&
        target.video.currentSrc === current.source
      ) {
        controls?.sync(current.session)
        return
      }
      stop()
      // WXT attaches UI cleanup to the context. Give each player its own lifetime
      // so the document does not retain previous episodes or their React roots.
      const lifetime = new ContentScriptContext('luma-player', { noScriptStartedPostMessage: true })
      const session = createSession(adapter, target, settings)
      current = { lifetime, session, source: target.video.currentSrc }
      controls?.sync(session)
      resumeQueue()
      void mountPlayer(lifetime, session, adapter).catch(() => {
        if (!lifetime.signal.aborted) {
          stop()
          console.warn('Luma: не удалось подключить интерфейс к плееру.')
        }
      })
    }

    function disconnect() {
      stopObserving?.()
      stopObserving = undefined
      clearInterval(checkTimer)
      checkTimer = undefined
      controls?.dispose()
      controls = undefined
      deactivate()
    }
    const unsubscribe = observeSettings((next) => {
      setUiLanguage(next.uiLanguage)
      const active = next.enabled && next[adapter.id]
      if (!settings || active !== (settings.enabled && settings[adapter.id])) {
        setTrackActivity(active)
        void chrome.runtime.sendMessage({ type: 'luma:site-icon', enabled: active }).catch(() => {})
      }
      settings = next
      if (!next.enabled) return disconnect()
      if (checkTimer === undefined) {
        checkTimer = window.setInterval(check, 750)
      } else if (next[adapter.id]) current?.session.configure(next)
      check()
    }, site)
    const onCommand: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (
      msg,
      sender,
      respond,
    ) => {
      if (ctx.isInvalid || sender.id !== chrome.runtime.id) return
      const reply = (value: unknown) => {
        if (!ctx.isInvalid) withLiveContext(() => respond(value))
      }
      if (
        msg?.type === 'luma:local-translate' &&
        !sender.tab &&
        sender.url === chrome.runtime.getURL('background.js')
      ) {
        const pair = typeof msg.pair?.source === 'string' && direction(msg.pair.source)
        if (!current || !pair || pair.target !== msg.pair.target || typeof msg.text !== 'string') {
          reply({ error: 'no-page' })
          return
        }
        local ??= createChromeTranslator(retryTranslations)
        local.translate(msg.text, pair).then(
          (result) => {
            if ('error' in result && result.error === 'activation') waitingForClick = true
            reply(result)
          },
          () => reply({ error: 'temporary' }),
        )
        return true
      }
      if (sender.url !== chrome.runtime.getURL('popup.html')) return
      if (msg?.type === 'luma:site') {
        reply(adapter.id)
        return
      }
      const state = current?.session.store.getState()
      if (msg?.type === 'luma:status' && current && state) {
        // The popup may receive the queue notification before this tab has refreshed its store.
        const { session } = current
        void requestPhrases({ type: 'phrases:list', videoId: session.target.videoId })
          .catch(() => state.phrases)
          .then((phrases) =>
            reply(
              current?.session === session
                ? { language: state.language, count: state.rows.length, phrases }
                : null,
            ),
          )
        return true
      } else if (msg?.type === 'luma:status') {
        reply(null)
      }
    }
    withLiveContext(() => chrome.runtime.onMessage.addListener(onCommand))
    ctx.onInvalidated(() => {
      setTrackActivity(false)
      disconnect()
      unsubscribe()
      withLiveContext(() => chrome.runtime.onMessage.removeListener(onCommand))
    })
  },
})
