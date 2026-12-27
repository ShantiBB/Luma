import type { PlatformAdapter } from '../adapter'
import { events, parseSnapshot } from './bridge'
import { placeControls } from './controls'

export const kinoWatch: PlatformAdapter = {
  id: 'kino.watch',
  capabilities: {
    liveCaptions: true,
    fullTranscript: false,
    seek: true,
    customSubtitles: true,
    sidebar: false,
    fullscreen: true,
  },
  find() {
    const player = document.querySelector<HTMLElement>('media-player#player')
    const video = player?.querySelector<HTMLVideoElement>('media-provider video')
    if (!player || !video) return null
    return { player, video, videoId: 'kino.watch' + location.pathname.replace(/\/+$/, '') }
  },
  placeControls,
  subscribe({ player }, receive) {
    const session = crypto.randomUUID()
    const start = () =>
      player.dispatchEvent(new CustomEvent(events.start, { bubbles: true, detail: session }))
    const onData = (event: Event) => {
      if (event.target !== player) return
      const snapshot = parseSnapshot((event as CustomEvent).detail, session)
      if (snapshot !== undefined) receive(snapshot)
    }
    player.addEventListener(events.data, onData)
    document.addEventListener(events.ready, start)
    start()
    return () => {
      document.removeEventListener(events.ready, start)
      player.removeEventListener(events.data, onData)
      player.dispatchEvent(new CustomEvent(events.stop, { detail: session }))
    }
  },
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
