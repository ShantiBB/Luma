import type { PlatformAdapter } from '../adapter'
import { subscribe } from '../bridge'
import { placeControls } from './controls'

export const kinoWatch: PlatformAdapter = {
  id: 'kino.watch',
  capabilities: {
    liveCaptions: true,
    fullTranscript: false,
    seek: true,
    customSubtitles: true,
    sidebar: true,
    fullscreen: true,
  },
  find() {
    const player = document.querySelector<HTMLElement>('media-player#player')
    const video = player?.querySelector<HTMLVideoElement>('media-provider video')
    if (!player || !video) return null
    return { player, video, videoId: 'kino.watch' + location.pathname.replace(/\/+$/, '') }
  },
  observe(_, check) {
    const mutations = new MutationObserver(check)
    mutations.observe(document.documentElement, { subtree: true, childList: true })
    return () => mutations.disconnect()
  },
  placeControls,
  subscribe,
  captions({ player }) {
    let hidden: HTMLElement | null = null
    let previous = '',
      priority = ''
    return (showCustom) => {
      const current = showCustom ? player.querySelector<HTMLElement>('.player-captions') : null
      if (hidden === current) return
      if (hidden && hidden.style.visibility === 'hidden') {
        hidden.style.setProperty('visibility', previous, priority)
      }
      hidden = current
      if (current) {
        previous = current.style.visibility
        priority = current.style.getPropertyPriority('visibility')
        current.style.setProperty('visibility', 'hidden', 'important')
      }
    }
  },
}
