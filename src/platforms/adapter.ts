import type { RawCue } from '../subtitles/timeline'
import type { Site } from '../library/sites'

export interface PlayerTarget {
  player: HTMLElement
  /** Stable area shared by the resizable native player and the sidebar. */
  layoutRoot?: HTMLElement
  video: HTMLVideoElement
  videoId: string
}

export interface TrackSnapshot {
  trackId: string
  language: string
  rows: RawCue[]
  /** Confirmed only after processing all parts of this track. */
  complete?: true
  /** Additional transcript rows for browsing, never a playback clock source. */
  supplemental?: true
  /** One or more supplemental segments could not be fetched. */
  loadFailed?: true
}

export interface PlayerControls {
  site: HTMLElement
  previous: HTMLElement
  next: HTMLElement
}

export interface PlatformAdapter {
  id: Site
  capabilities: {
    fullTranscript: boolean
    liveCaptions: boolean
    seek: boolean
    fullscreen: boolean
    sidebar: boolean
    customSubtitles: boolean
  }
  find(): PlayerTarget | null
  /** Listen for site navigation and changes to the current player's controls. */
  observe(player: HTMLElement | undefined, check: () => void): () => void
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
