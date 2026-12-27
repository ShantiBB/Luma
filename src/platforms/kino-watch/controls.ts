import type { PlayerControls } from '../adapter'
import css from './controls.css?inline'

export function placeControls(player: HTMLElement, { site, previous, next }: PlayerControls) {
  const style = document.createElement('style')
  style.textContent = css
  let toolbarButton: HTMLElement | null = null
  let backward: HTMLElement | null = null
  let forward: HTMLElement | null = null

  function alignStep(host: HTMLElement, seek: HTMLElement | null) {
    if (!seek?.parentElement) return
    // Measure the flex layout, unaffected by the hover animation on the native buttons.
    const seekX = seek.offsetLeft + seek.offsetWidth / 2
    const playX = seek.parentElement.clientWidth / 2
    host.style.left = seekX + (playX - seekX) * 0.43 + 'px'
    host.style.top = seek.offsetTop + 'px'
  }

  function align() {
    if (toolbarButton) {
      // The episodes button can remain in the DOM but be hidden for films.
      const neighbor = toolbarButton.offsetHeight
        ? toolbarButton
        : player.querySelector<HTMLElement>('.player-controls-row .btn-settings')
      const icon = neighbor?.querySelector('svg')
      site.style.setProperty('--size', neighbor?.offsetHeight ? neighbor.offsetHeight + 'px' : null)
      site.style.setProperty('--icon-size', icon ? getComputedStyle(icon).width : null)
    }
    alignStep(previous, backward)
    alignStep(next, forward)
  }
  const resize = new ResizeObserver(align)

  function insert(host: HTMLElement, anchor: HTMLElement | null) {
    if (!anchor) return host.remove()
    if (host === site) {
      if (host.nextElementSibling !== anchor) anchor.before(host)
    } else if (host.previousElementSibling !== anchor) anchor.after(host)
    resize.observe(anchor)
    if (anchor.parentElement) resize.observe(anchor.parentElement)
  }

  return {
    sync(showSteps: boolean) {
      if (!style.isConnected) player.append(style)
      const row = player.querySelector('.player-controls-row')
      const center = showSteps ? player.querySelector('.desktop-center-controls') : null
      const neighbor =
        row?.querySelector<HTMLElement>(':scope > :is(.btn-episodes, .chapters-toggle)') ??
        row?.querySelector<HTMLElement>(':scope > .btn-settings') ??
        null
      const back = center?.querySelector<HTMLElement>('.desktop-seek-btn.seek-backward') ?? null
      const ahead = center?.querySelector<HTMLElement>('.desktop-seek-btn.seek-forward') ?? null
      if (
        neighbor === toolbarButton &&
        back === backward &&
        ahead === forward &&
        site.nextElementSibling === neighbor &&
        previous.previousElementSibling === back &&
        next.previousElementSibling === ahead
      )
        return
      resize.disconnect()
      toolbarButton = neighbor
      backward = back
      forward = ahead
      insert(site, toolbarButton)
      insert(previous, backward)
      insert(next, forward)
      align()
    },
    dispose() {
      resize.disconnect()
      style.remove()
    },
  }
}
