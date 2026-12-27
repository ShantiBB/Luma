import type { TrackSnapshot } from '../adapter'
import { captionSource, parseTimedText, watchId, type Source } from './timedtext'

interface Track {
  languageCode?: string
  kind?: string
  name?: string
  translationLanguage?: { languageCode?: string }
}

interface Player extends HTMLElement {
  getOption?(module: string, key: string): Track | undefined
  getVideoData?(): { video_id?: string }
}

type Captions = { source: Source; snapshot: TrackSnapshot }

// Listen at document_start so a default-on track isn't missed while the extension
// is loading. Do not issue new requests, consume the player's streams or change
// the result of a page request. Only inspect the desktop caption endpoint.
function readCaptions(receive: (source: Source, body: unknown) => void) {
  const xhr = XMLHttpRequest.prototype
  xhr.open = new Proxy(xhr.open, {
    apply(open, request: XMLHttpRequest, args) {
      const result = Reflect.apply(open, request, args)
      const source = captionSource(String(args[1]))
      if (source) {
        request.addEventListener(
          'loadend',
          () => {
            if (request.status !== 200 || !['', 'text', 'json'].includes(request.responseType)) return
            receive(source, request.response)
          },
          { once: true },
        )
      }
      return result
    },
  })

  const fetch = window.fetch
  window.fetch = function (...args) {
    const response = fetch.apply(this, args)
    const input = args[0]
    const source = captionSource(input instanceof Request ? input.url : String(input))
    if (source) {
      void response
        .then(async (result) => {
          if (!result.ok || Number(result.headers.get('content-length')) > 8_000_000) return
          receive(source, await result.clone().text())
        })
        .catch(() => {})
    }
    return response
  }
}

function selected(player: Player, video: string, tracks: Captions[]) {
  if (
    !player.isConnected ||
    watchId(new URL(location.href)) !== video ||
    player.matches('.ad-showing, .ad-interrupting') ||
    player.querySelector('.ytp-subtitles-button')?.getAttribute('aria-pressed') === 'false'
  )
    return null
  let track: Track | undefined
  try {
    const playing = player.getVideoData?.()?.video_id
    if (playing && playing !== video) return null
    track = player.getOption?.('captions', 'track')
  } catch {
    // The player can be between two videos during client-side navigation.
    return null
  }
  const match = tracks.find(({ source }) => {
    if (source.video !== video) return false
    if (!track?.languageCode)
      return !track && !!player.querySelector('.ytp-subtitles-button[aria-pressed="true"]')
    return (
      source.lang === track.languageCode &&
      source.auto === (track.kind === 'asr') &&
      source.translated === (track.translationLanguage?.languageCode || '') &&
      source.name === (track.name || '')
    )
  })
  return match?.snapshot ?? null
}

export function youtubeTracks() {
  // A short in-memory list also handles switching CC off/on, or activating
  // Luma after YouTube has already cached a caption response for this video.
  const tracks: Captions[] = []
  let refresh: (() => void) | undefined
  readCaptions((source, body) => {
    if (source.video !== watchId(new URL(location.href))) return
    const rows = parseTimedText(body, source.auto)
    if (!rows.length) return
    const trackId = JSON.stringify(source)
    const existing = tracks.findIndex(({ snapshot }) => snapshot.trackId === trackId)
    if (existing >= 0) tracks.splice(existing, 1)
    tracks.unshift({ source, snapshot: { trackId, language: source.translated || source.lang, rows } })
    if (tracks.length > 3) tracks.pop()
    refresh?.()
  })

  return (player: Player, emit: (data: TrackSnapshot | null) => void) => {
    const video = watchId(new URL(location.href))
    if (!video) return () => {}
    let previous: TrackSnapshot | null = null
    function update() {
      const snapshot = selected(player, video!, tracks)
      if (previous === snapshot) return
      previous = snapshot
      emit(snapshot)
    }
    refresh = update
    const changes = new MutationObserver(update)
    changes.observe(player, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] })
    // YouTube also changes language without toggling the CC button or making a request.
    const timer = window.setInterval(update, 500)
    update()
    return () => {
      refresh = undefined
      clearInterval(timer)
      changes.disconnect()
    }
  }
}
