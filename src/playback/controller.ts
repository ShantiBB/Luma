import type { Cue } from '../subtitles/timeline'

interface PlaybackOptions {
  pause: 'off' | 'now' | 'end'
  resumeMs: number
  pauseAfterReplay: boolean
}

export function createPlayback(
  video: HTMLVideoElement,
  onPin: (cue: Cue | null) => void,
  onError: (err: unknown) => void,
) {
  let options: PlaybackOptions = { pause: 'end', resumeMs: 300, pauseAfterReplay: true }
  let ownedPause: 'hover' | 'replay' | null = null
  let inside: Cue | null = null
  let dictionaryOpen = false
  let resumeTimer: ReturnType<typeof setTimeout> | undefined
  let endTimer: ReturnType<typeof setTimeout> | undefined
  let target: { cue: Cue; source: 'hover' | 'overlay' | 'sidebar' } | null = null
  let pendingPauses = 0
  let starting = false
  let generation = 0

  function reset() {
    generation++
    clearTimeout(resumeTimer)
    clearTimeout(endTimer)
    target = null
    ownedPause = null
    starting = false
    onPin(null)
  }

  async function play(fromMs?: number) {
    const request = ++generation
    try {
      if (fromMs !== undefined) video.currentTime = fromMs / 1000
      starting = video.paused
      await video.play()
    } catch (error) {
      if (request !== generation) return
      reset()
      if (!(error instanceof DOMException && error.name === 'AbortError')) onError(error)
    }
  }

  function pause(reason: 'hover' | 'replay') {
    // pause() changes paused immediately, but the event arrives in a later task.
    generation++
    pendingPauses++
    ownedPause = reason
    video.pause()
  }

  function onPause() {
    if (pendingPauses > 0) pendingPauses--
    // A queued manual pause predating an explicit replay must not cancel that replay.
    else if (!starting || video.paused) reset()
  }

  function onPlay() {
    starting = false
    if (!video.paused && ownedPause) reset()
  }

  function onSeek() {
    const position = Math.round(video.currentTime * 1000)
    if (
      !target ||
      target.cue.endMs === null ||
      position < target.cue.startMs ||
      position >= target.cue.endMs
    ) {
      reset()
      return
    }
    checkEnd()
  }

  function checkEnd() {
    clearTimeout(endTimer)
    if (!target || target.cue.endMs === null || video.paused || video.seeking) return
    // The timer is a wake-up hint only. Buffering and rate changes move the deadline.
    const remaining = target.cue.endMs - Math.round(video.currentTime * 1000)
    if (remaining > 0) {
      const delay = remaining / (video.playbackRate || 1)
      endTimer = setTimeout(checkEnd, Math.max(8, Math.min(250, delay)))
      return
    }
    const { cue, source } = target
    target = null
    if (source === 'sidebar' || (source === 'overlay' && !options.pauseAfterReplay)) return
    pause(source === 'hover' ? 'hover' : 'replay')
    onPin(cue)
  }

  const lifecycle = new AbortController()
  const { signal } = lifecycle
  video.addEventListener('pause', onPause, { signal })
  video.addEventListener('play', onPlay, { signal })
  video.addEventListener('ended', reset, { signal })
  video.addEventListener(
    'emptied',
    () => {
      pendingPauses = 0
      inside = null
      dictionaryOpen = false
      reset()
    },
    { signal },
  )
  video.addEventListener('seeking', onSeek, { signal })
  video.addEventListener('seeked', onSeek, { signal })
  video.addEventListener('timeupdate', checkEnd, { signal })
  video.addEventListener('ratechange', checkEnd, { signal })

  function hover(cue: Cue | null) {
    if (signal.aborted || inside === cue) return
    inside = cue
    if (target && target.source !== 'hover') return
    if (inside && options.pause === 'now' && !video.paused) {
      pause('hover')
    }
    if (cue && options.pause === 'end' && !video.paused) {
      target = { cue, source: 'hover' }
      checkEnd()
    }
    updateResume()
  }

  function updateResume() {
    clearTimeout(resumeTimer)
    if (inside || dictionaryOpen || (target && target.source !== 'hover')) return
    clearTimeout(endTimer)
    target = null
    if (ownedPause === 'hover') {
      resumeTimer = setTimeout(() => {
        ownedPause = null
        onPin(null)
        void play()
      }, options.resumeMs)
    }
  }

  return {
    configure(next: PlaybackOptions) {
      if (signal.aborted) return
      if (next.pause !== 'end' && target?.source === 'hover') reset()
      options = next
    },
    dictionary(open: boolean) {
      if (signal.aborted || dictionaryOpen === open) return
      dictionaryOpen = open
      updateResume()
    },
    hover,
    correct(previous: Cue, next: Cue) {
      if (inside === previous) inside = next
      if (target?.cue === previous) target.cue = next
    },
    sync() {
      // Pin the outgoing cue before the subtitle renderer changes its hover target.
      if (target && target.cue.endMs !== null && Math.round(video.currentTime * 1000) >= target.cue.endMs) {
        checkEnd()
      }
    },
    seek(startMs: number) {
      if (signal.aborted) return
      try {
        video.currentTime = startMs / 1000
      } catch (error) {
        onError(error)
      }
      // Release a pinned phrase at the new time and cancel any pending resume.
      reset()
    },
    replay(cue: Cue, source: 'overlay' | 'sidebar') {
      if (signal.aborted) return
      reset()
      if (cue.endMs !== null) target = { cue, source }
      void play(cue.startMs)
      checkEnd()
    },
    dispose() {
      if (signal.aborted) return
      lifecycle.abort()
      reset()
    },
  }
}
