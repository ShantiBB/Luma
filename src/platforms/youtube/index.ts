import type { PlatformAdapter } from '../adapter'
import { subscribe } from '../bridge'
import { placeControls } from './controls'
import { watchId } from './timedtext'

export const youtube: PlatformAdapter = {
  id: 'youtube.com',
  capabilities: {
    fullTranscript: true,
    liveCaptions: false,
    seek: true,
    customSubtitles: true,
    sidebar: true,
    fullscreen: true,
  },
  find() {
    const id = watchId(new URL(location.href))
    if (!id) return null
    const player = document.getElementById('movie_player')
    if (!player?.parentElement || player.matches('.ad-showing, .ad-interrupting, .ytp-player-minimized'))
      return null
    const video = player.querySelector<HTMLVideoElement>('video.html5-main-video')
    if (!video) return null
    return { player, layoutRoot: player.parentElement, video, videoId: 'youtube.com/' + id }
  },
  observe(player, check) {
    // Skip mutations in comments and recommendations. During an ad the
    // player still exists and must be watched for the return to the video.
    const container = player ?? document.getElementById('movie_player')
    const children = new MutationObserver(check)
    const mode = new MutationObserver(check)
    if (container && location.pathname === '/watch') {
      children.observe(container, { childList: true, subtree: true })
      mode.observe(container, { attributes: true, attributeFilter: ['class'] })
    }
    document.addEventListener('yt-navigate-finish', check)
    document.addEventListener('yt-page-data-updated', check)
    return () => {
      children.disconnect()
      mode.disconnect()
      document.removeEventListener('yt-navigate-finish', check)
      document.removeEventListener('yt-page-data-updated', check)
    }
  },
  placeControls,
  subscribe,
  captions({ player }) {
    return (custom) => player.toggleAttribute('data-luma-captions', custom)
  },
}
