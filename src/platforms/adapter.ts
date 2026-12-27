import type { RawCue } from '../subtitles/timeline'

export interface PlayerTarget {
  player: HTMLElement
  video: HTMLVideoElement
  videoId: string
}

export interface TrackSnapshot {
  trackId: string
  language: string
  rows: RawCue[]
}

export interface PlayerControls {
  site: HTMLElement
  previous: HTMLElement
  next: HTMLElement
}

export interface PlatformAdapter {
  id: string
  capabilities: {
    fullTranscript: boolean
    liveCaptions: boolean
    seek: boolean
    fullscreen: boolean
    sidebar: boolean
    customSubtitles: boolean
  }
  find(): PlayerTarget | null
  placeControls?(
    player: HTMLElement,
    controls: PlayerControls,
  ): {
    sync: (showSteps: boolean) => void
    dispose: () => void
  }
  subscribe(target: PlayerTarget, receive: (snapshot: TrackSnapshot | null) => void): () => void
  captions(target: PlayerTarget): (showCustom: boolean) => void
}
