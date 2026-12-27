// Read-only page function for Chrome DevTools MCP evaluate_script (function).
// Report aggregate results only. Don't log cue text, resource URLs or headers.
() => {
  if (location.hostname !== 'kino.watch') return { status: 'different-site' }
  const player = document.querySelector('media-player#player')
  const video = player?.querySelector('media-provider video')
  if (!video) return { status: 'no-video' }

  const ms = seconds => Number.isFinite(seconds) ? Math.round(seconds * 1000) : null
  const track = player.textTracks?.selected
  const info = {
    status: track ? 'selected' : 'no-selected-track',
    paused: video.paused,
    positionMs: ms(video.currentTime),
    durationMs: ms(video.duration),
    nativeEnabled: Array.from(video.textTracks).filter(t => t.mode !== 'disabled').length,
    trackCount: player.textTracks?.length ?? 0,
    fullscreen: document.fullscreenElement === player,
    captionsLayer: !!player.querySelector('.player-captions'),
    controls: !!player.querySelector('.player-controls-row'),
  }
  if (!track) return info

  const cues = Array.from(track.cues ?? [])
  const keys = new Set()
  let latestEnd = null
  let duplicates = 0
  let overlaps = 0
  let invalid = 0
  for (const cue of cues.sort((a, b) => a.startTime - b.startTime)) {
    const start = ms(cue.startTime)
    const end = ms(cue.endTime)
    if (start === null || end === null || end <= start) {
      invalid++
      continue
    }
    const key = JSON.stringify([start, end, cue.text])
    if (keys.has(key)) {
      duplicates++
      continue
    }
    keys.add(key)
    if (latestEnd !== null && start < latestEnd) overlaps++
    latestEnd = Math.max(latestEnd ?? end, end)
  }
  info.cues = {
    total: cues.length, unique: keys.size, duplicates, overlaps, invalid,
    active: track.activeCues?.length ?? null, latestEndMs: latestEnd,
    language: track.language, type: track.type,
  }

  const hls = player.provider?.instance
  const selected = hls?.subtitleTracks?.[hls.subtitleTrack]
  const details = selected?.details
  if (details && selected.name === track.label && selected.lang === track.language) {
    // Resource timings can be evicted. A request doesn't prove successful parsing.
    const seen = new Set(performance.getEntriesByType('resource').map(e => e.name))
    info.playlist = {
      live: details.live,
      durationMs: ms(details.totalduration),
      segments: details.fragments.map(f => ({
        startMs: ms(f.start), endMs: ms(f.end), requestSeen: seen.has(f.url),
      })),
    }
  }
  return info
}
