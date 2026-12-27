import { defineContentScript } from 'wxt/utils/define-content-script'
import { exposeTrack } from '../platforms/bridge'
import { youtubeTracks } from '../platforms/youtube/page'

export default defineContentScript({
  // YouTube can enter /watch from the home feed without a document load.
  matches: ['https://www.youtube.com/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    const tracks = youtubeTracks()
    exposeTrack('#movie_player', tracks.observe, tracks.setActive)
  },
})
