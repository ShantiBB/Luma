import { defineContentScript } from 'wxt/utils/define-content-script'
import { exposeTrack } from '../platforms/bridge'
import { observeKinoTrack } from '../platforms/kino-watch/page'

// This entrypoint runs with page privileges. Only read the selected subtitle track.
export default defineContentScript({
  matches: ['https://kino.watch/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    exposeTrack('media-player#player', observeKinoTrack)
  },
})
