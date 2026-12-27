import { defineContentScript } from 'wxt/utils/define-content-script'
import { events } from '../platforms/kino-watch/bridge'
import { observeKinoTrack } from '../platforms/kino-watch/page'

// This entrypoint runs with page privileges. Only read the selected subtitle track.
export default defineContentScript({
  matches: ['https://kino.watch/*'],
  world: 'MAIN',
  runAt: 'document_start',
  main() {
    let stop: (() => void) | undefined
    document.addEventListener(events.start, (event) => {
      const player = event.target
      const session = (event as CustomEvent).detail
      if (
        !(player instanceof HTMLElement) ||
        !player.matches('media-player#player') ||
        typeof session !== 'string' ||
        session.length > 64
      )
        return
      stop?.()
      const dispose = observeKinoTrack(player, (data) => {
        player.dispatchEvent(
          new CustomEvent(events.data, {
            detail: JSON.stringify({ session, data }),
          }),
        )
      })
      const unsubscribe = (e: Event) => {
        if ((e as CustomEvent).detail === session) stop?.()
      }
      player.addEventListener(events.stop, unsubscribe)
      stop = () => {
        player.removeEventListener(events.stop, unsubscribe)
        dispose()
        stop = undefined
      }
    })
    document.dispatchEvent(new Event(events.ready))
  },
})
