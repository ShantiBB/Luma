import type { Session } from '../../session/session'
import { savePlayerSettings, type PlayerSettings } from '../../library/settings'
import { siteForUrl } from '../../library/sites'
import { withLiveContext } from '../../library/local-changes'
import { getLabels } from '../../locales'

export function changeSettings(patch: Partial<PlayerSettings>) {
  withLiveContext(() => {
    const site = siteForUrl(location.href)
    if (site) void savePlayerSettings(site, patch).catch(() => console.warn('Luma', getLabels().error))
  })
}

export function limits(size: number) {
  const max = Math.round(Math.min(size * 0.56, Math.max(300, size - 460)))
  return { min: Math.min(276, max), max }
}

// Preview a drag without persisting every pointer movement.
export function sizePanel(player: HTMLElement, requested: number) {
  const { min, max } = limits(player.clientWidth)
  const width = Math.min(max, Math.max(min, Math.round(requested)))
  const remaining = player.clientWidth - width
  player.style.setProperty('--luma-panel-width', width + 'px')
  player.style.setProperty('--luma-scale', String(Math.min(1, remaining / 480)))
  player.toggleAttribute('data-luma-compact', remaining < 840)
  return width
}

export function setupPanel(session: Session, signal: AbortSignal) {
  const player = session.layoutRoot
  function reset() {
    player.removeAttribute('data-luma-panel')
    player.removeAttribute('data-luma-compact')
    player.style.removeProperty('--luma-panel-width')
    player.style.removeProperty('--luma-scale')
  }
  function update() {
    const { panelOpen, panelWidth } = session.store.getState().settings
    if (!panelOpen) return reset()
    player.setAttribute('data-luma-panel', '')
    sizePanel(player, panelWidth)
  }
  const observer = new ResizeObserver(update)
  observer.observe(player)
  const unsubscribe = session.store.subscribe(({ settings }, old) => {
    if (settings.panelWidth !== old.settings.panelWidth || settings.panelOpen !== old.settings.panelOpen)
      update()
  })
  update()
  signal.addEventListener(
    'abort',
    () => {
      unsubscribe()
      observer.disconnect()
      reset()
    },
    { once: true },
  )
}
