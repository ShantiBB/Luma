import { defineContentScript } from 'wxt/utils/define-content-script'
import { ContentScriptContext } from 'wxt/utils/content-script-context'
import { kinoWatch } from '../platforms/kino-watch'
import { createSession, type Session } from '../session/session'
import { observeSettings, type Settings } from '../library/settings'
import { requestPhrases } from '../library/requests'
import { withLiveContext } from '../library/local-changes'
import { mountPlayer } from '../ui/mount'
import { mountControls } from '../ui/controls'
export default defineContentScript({
  matches: ['https://kino.watch/*'],
  main(ctx) {
    const adapter = kinoWatch
    let current: { session: Session; lifetime: ContentScriptContext; source: string } | undefined
    let controls: ReturnType<typeof mountControls> | undefined
    let settings: Settings
    let checkTimer: number | undefined
    const mutations = new MutationObserver(check)
    function stop() {
      if (!current) return
      current.lifetime.abort()
      current.session.dispose()
      current = undefined
    }

    async function toggleSite(enabled: boolean) {
      if (ctx.isInvalid || !chrome.runtime?.id) return
      await chrome.storage.local.set({ 'kino.watch': enabled })
    }

    function check() {
      if (ctx.isInvalid || !settings.enabled) return
      const target = adapter.find()
      // The toolbar switch must outlive the subtitle session so it can turn it back on.
      if (controls?.player !== target?.player) {
        controls?.dispose()
        controls =
          target && adapter.placeControls
            ? mountControls(target.player, adapter.placeControls, toggleSite)
            : undefined
      }
      if (!target || !settings['kino.watch']) {
        stop()
        controls?.sync(null)
        return
      }
      if (
        current &&
        target.player === current.session.target.player &&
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
      void mountPlayer(lifetime, session, adapter).catch(() => {
        if (!lifetime.signal.aborted) {
          stop()
          console.warn('Luma: не удалось подключить интерфейс к плееру.')
        }
      })
    }

    function disconnect() {
      mutations.disconnect()
      clearInterval(checkTimer)
      checkTimer = undefined
      controls?.dispose()
      controls = undefined
      stop()
    }
    const unsubscribe = observeSettings((next) => {
      const active = next.enabled && next['kino.watch']
      if (!settings || active !== (settings.enabled && settings['kino.watch'])) {
        void chrome.runtime.sendMessage({ type: 'luma:site-icon', enabled: active }).catch(() => {})
      }
      settings = next
      if (!next.enabled) return disconnect()
      if (checkTimer === undefined) {
        mutations.observe(document.documentElement, { subtree: true, childList: true })
        checkTimer = window.setInterval(check, 750)
      } else if (next['kino.watch']) current?.session.configure(next)
      check()
    })
    const onCommand: Parameters<typeof chrome.runtime.onMessage.addListener>[0] = (
      msg,
      sender,
      respond,
    ) => {
      if (ctx.isInvalid || sender.id !== chrome.runtime.id) return
      const reply = (value: unknown) => {
        if (!ctx.isInvalid) withLiveContext(() => respond(value))
      }
      if (sender.url !== chrome.runtime.getURL('popup.html')) return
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
      } else if (msg?.type === 'luma:replay') {
        const cue = state?.phrases.find((c) => c.startMs === msg.startMs && c.endMs === msg.endMs)
        if (cue) current?.session.replay(cue, 'sidebar')
        reply(Boolean(cue))
      }
    }
    withLiveContext(() => chrome.runtime.onMessage.addListener(onCommand))
    ctx.onInvalidated(() => {
      disconnect()
      unsubscribe()
      withLiveContext(() => chrome.runtime.onMessage.removeListener(onCommand))
    })
  },
})
