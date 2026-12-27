import { createRoot } from 'react-dom/client'
import { createShadowRootUi } from 'wxt/utils/content-script-ui/shadow-root'
import type { ContentScriptContext } from 'wxt/utils/content-script-context'
import type { Session } from '../session/session'
import type { PlatformAdapter } from '../platforms/adapter'
import { Player } from './Player'
import { isolatedEvents } from './controls'
import { setupPanel } from './sidebar/layout'
import { setupShortcuts } from './shortcuts'
import css from './player.css?inline'

export async function mountPlayer(ctx: ContentScriptContext, session: Session, adapter: PlatformAdapter) {
  const { signal } = ctx
  const {
    layoutRoot,
    target: { video },
  } = session
  const setCaptions = adapter.captions(session.target)
  const ui = await createShadowRootUi(ctx, {
    name: 'luma-player',
    css,
    inheritStyles: true,
    position: 'inline',
    anchor: layoutRoot,
    isolateEvents: isolatedEvents,
    onMount(container) {
      const root = createRoot(container)
      root.render(<Player session={session} />)
      return root
    },
    onRemove(root) {
      root?.unmount()
      setCaptions(false)
    },
  })
  if (signal.aborted) return
  setupShortcuts(session, signal)
  if (adapter.capabilities.sidebar) setupPanel(session, signal)
  ui.mount()
  const initial = session.store.getState()
  ui.uiContainer.dataset.theme = initial.settings.uiTheme
  setCaptions(initial.hideNativeCaptions)
  const unsubscribe = session.store.subscribe(({ settings, hideNativeCaptions }, previous) => {
    if (settings.uiTheme !== previous.settings.uiTheme) ui.uiContainer.dataset.theme = settings.uiTheme
    if (hideNativeCaptions !== previous.hideNativeCaptions) setCaptions(hideNativeCaptions)
  })
  function resize() {
    const rect = video.getBoundingClientRect()
    const aspect = video.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 0
    const height = aspect ? Math.min(rect.height, rect.width / aspect) : rect.height
    const padding = (rect.height - height) / 2 + layoutRoot.getBoundingClientRect().bottom - rect.bottom
    ui.shadowHost.style.setProperty('--luma-scale-unit', height / 720 + 'px')
    ui.shadowHost.style.setProperty('--luma-video-height', height + 'px')
    ui.shadowHost.style.setProperty('--luma-video-bottom', Math.max(0, padding) + 'px')
  }
  const observer = new ResizeObserver(resize)
  observer.observe(video)
  observer.observe(layoutRoot)
  resize()
  video.addEventListener('loadedmetadata', resize, { signal })
  video.addEventListener('resize', resize, { signal })
  document.addEventListener('fullscreenchange', resize, { signal })
  const layers = new MutationObserver(() => {
    // Some players replace the contents of their container on a quality change.
    if (layoutRoot.isConnected && !ui.shadowHost.isConnected) layoutRoot.append(ui.shadowHost)
  })
  layers.observe(layoutRoot, { childList: true, subtree: true })
  signal.addEventListener(
    'abort',
    () => {
      unsubscribe()
      layers.disconnect()
      observer.disconnect()
    },
    { once: true },
  )
}
