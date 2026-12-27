import type { PlatformAdapter } from '../adapter'
import css from './controls.css?inline'

// Autoplay can be nested in a group or omitted entirely, for example on playlists.
function toolbarAnchor(right: HTMLElement) {
  const autoplay = right.querySelector(
    '.ytp-autonav-toggle, .ytp-autonav-toggle-button, [data-tooltip-target-id="ytp-autonav-toggle-button"]',
  )
  return (
    autoplay?.closest<HTMLElement>('button, .ytp-button') ??
    right.querySelector<HTMLElement>('.ytp-subtitles-button') ??
    right.querySelector<HTMLElement>('.ytp-settings-button')
  )
}

export const placeControls: NonNullable<PlatformAdapter['placeControls']> = (
  player,
  { site, previous, next },
) => {
  const frame = player.parentElement!
  if (getComputedStyle(frame).position === 'static') frame.setAttribute('data-luma-youtube-anchor', '')
  const style = document.createElement('style')
  style.textContent = css
  for (const step of [previous, next]) step.setAttribute('data-chevron', '')
  let toolbar: HTMLElement | null = null
  let button: HTMLElement | null = null
  let panelWidth = ''

  // YouTube caches pixel widths for the seek bar and chapters until a resize.
  // Notify it only when the panel changes the width available to the player.
  const layout = new ResizeObserver(() => {
    const width = frame.style.getPropertyValue('--luma-panel-width')
    if (width === panelWidth) return
    panelWidth = width
    window.dispatchEvent(new Event('resize'))
  })
  layout.observe(player)

  function measure() {
    const width = button?.offsetWidth || 48
    const height = button?.offsetHeight || 40
    const toolbarHeight = toolbar?.offsetHeight || 60
    site.style.width = width + 'px'
    site.style.height = height + 'px'
    site.style.setProperty('--size', Math.min(height, width) + 'px')
    site.style.setProperty('--icon-size', Math.round(height * 0.6) + 'px')
    frame.style.setProperty('--luma-toolbar-height', toolbarHeight + 'px')
  }
  const resize = new ResizeObserver(measure)

  return {
    sync(showSteps) {
      if (!style.isConnected) player.append(style)
      const right = player.querySelector<HTMLElement>('.ytp-right-controls')
      const anchor = right && toolbarAnchor(right)
      if (anchor) {
        if (site.nextElementSibling !== anchor) anchor.before(site)
      } else site.remove()

      const bar = player.querySelector<HTMLElement>('.ytp-chrome-bottom')
      const neighbor = right?.querySelector<HTMLElement>('.ytp-settings-button') ?? anchor
      if (bar !== toolbar || neighbor !== button) {
        resize.disconnect()
        toolbar = bar
        button = neighbor
        if (toolbar) resize.observe(toolbar)
        if (button) resize.observe(button)
        measure()
      }

      for (const step of [next, previous]) {
        if (!showSteps) step.remove()
        else if (step.parentElement !== player) player.append(step)
      }
    },
    dispose() {
      layout.disconnect()
      resize.disconnect()
      style.remove()
      frame.style.removeProperty('--luma-toolbar-height')
      frame.removeAttribute('data-luma-youtube-anchor')
      if (panelWidth && player.isConnected) window.dispatchEvent(new Event('resize'))
    },
  }
}
