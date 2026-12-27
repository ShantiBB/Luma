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
  // The isolated script reads storage after document_start. Keep early responses
  // untouched until it confirms activity, including on an initially disabled tab.
  const ready = Promise.withResolvers<void>()
  const controller = new AbortController()
  const { signal } = controller
  const xhr = XMLHttpRequest.prototype
  const originalOpen = xhr.open
  const open = new Proxy(originalOpen, {
    apply(open, request: XMLHttpRequest, args) {
      const result = Reflect.apply(open, request, args)
      if (signal.aborted) return result
      const source = captionSource(String(args[1]))
      if (source) {
        request.addEventListener(
          'loadend',
          async () => {
            await ready.promise
            if (signal.aborted) return
            if (request.status !== 200 || !['', 'text', 'json'].includes(request.responseType)) return
            receive(source, request.response)
          },
          { once: true, signal },
        )
      }
      return result
    },
  })
  xhr.open = open

  const fetch = window.fetch
  const wrappedFetch: typeof fetch = function (this: Window, ...args) {
    const response = fetch.apply(this, args)
    if (signal.aborted) return response
    const input = args[0]
    const source = captionSource(input instanceof Request ? input.url : String(input))
    if (source) {
      void response
        .then(async (result) => {
          if (signal.aborted || !result.ok || Number(result.headers.get('content-length')) > 8_000_000) return
          const copy = result.clone()
          await ready.promise
          if (signal.aborted) return copy.body?.cancel()
          const body = await copy.text()
          if (!signal.aborted) receive(source, body)
        })
        .catch(() => {})
    }
    return response
  }
  window.fetch = wrappedFetch
  return {
    enable: ready.resolve,
    dispose() {
      controller.abort()
      ready.resolve()
      // Respect any other page scripts that subsequently wrapped these methods.
      if (window.fetch === wrappedFetch) window.fetch = fetch
      if (xhr.open === open) xhr.open = originalOpen
    },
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
  function receive(source: Source, body: unknown) {
    if (source.video !== watchId(new URL(location.href))) return
    const rows = parseTimedText(body, source.auto)
    if (!rows.length) return
    const trackId = JSON.stringify(source)
    const existing = tracks.findIndex(({ snapshot }) => snapshot.trackId === trackId)
    if (existing >= 0) tracks.splice(existing, 1)
    tracks.unshift({
      source,
      snapshot: { trackId, language: source.translated || source.lang, rows, complete: true },
    })
    if (tracks.length > 3) tracks.pop()
    refresh?.()
  }

  let reader: ReturnType<typeof readCaptions> | undefined = readCaptions(receive)
  function setActive(active: boolean) {
    if (active) {
      reader ??= readCaptions(receive)
      reader.enable()
    } else {
      reader?.dispose()
      reader = undefined
    }
  }

  function observe(player: Player, emit: (data: TrackSnapshot | null) => void) {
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
  return { observe, setActive }
}
