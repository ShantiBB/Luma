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
    return (custom) => player.toggleAttribute('data-luma-captions', custom)
  },
}
