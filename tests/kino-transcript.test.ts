import { afterEach, expect, it, vi } from 'vitest'
import { transcriptPlan, readTranscript } from '../src/platforms/kino-watch/transcript'
import { observeKinoTrack } from '../src/platforms/kino-watch/page'

const track = { label: 'ENG #27', language: 'eng' }
const native = [
  { startTime: 1, endTime: 2, text: 'Start' },
  { startTime: 3, endTime: 4, text: 'Stop' },
]
const reference = 'WEBVTT\n\n00:00:01.100 --> 00:00:02.100\nStart\n\n00:00:03.100 --> 00:00:04.100\nStop'
const late = 'WEBVTT\n\n00:20:04.100 --> 00:20:05.100\nLate'
function fixture() {
  const fragments = [0, 1, 2].map((n) => ({
    url: 'https://demo.cdntogo.net/hls/v/subtitles/eng/' + n + '.vtt',
    start: n * 600,
    end: (n + 1) * 600,
    cc: 0,
  }))
  const playlist = { name: track.label, lang: track.language, details: { live: false, fragments } }
  const player = Object.assign(new EventTarget(), {
    provider: { instance: { subtitleTracks: [playlist], subtitleTrack: 0 } },
    hasAttribute: () => true,
    textTracks: { selected: Object.assign(new EventTarget(), track, { cues: native }) },
  }) as unknown as HTMLElement
  return { player, playlist, fragments }
}

afterEach(() => vi.unstubAllGlobals())

it('only reads the selected VOD track on the expected subtitle CDN path', () => {
  const { player, playlist, fragments } = fixture()
  expect(transcriptPlan(player, track, native)?.remaining).toEqual(fragments.slice(1))
  expect(transcriptPlan(player, { ...track, label: 'ENG #28' }, native)).toBeUndefined()
  expect(transcriptPlan(player, { ...track, language: 'rus' }, native)).toBeUndefined()
  playlist.details.live = true
  expect(transcriptPlan(player, track, native)).toBeUndefined()
  playlist.details.live = false
  fragments[2]!.cc = 1
  expect(transcriptPlan(player, track, native)).toBeUndefined()
  fragments[2]!.cc = 0
  for (const url of [
    'https://other.invalid/hls/v/subtitles/eng/2.vtt',
    'https://demo.cdntogo.net/hls/v/video/eng/2.vtt',
    'https://demo.cdntogo.net/hls/v/subtitles/eng/2.ts',
    'http://demo.cdntogo.net/hls/v/subtitles/eng/2.vtt',
  ]) {
    fragments[2]!.url = url
    expect(transcriptPlan(player, track, native)).toBeUndefined()
  }
})

it('keeps processing later parts after an unavailable one and applies the measured offset', async () => {
  const { player } = fixture()
  const plan = transcriptPlan(player, track, native)!
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(reference))
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(new Response(late))
  vi.stubGlobal('fetch', http)
  const deliver = vi.fn()
  expect(await readTranscript(plan, native, new AbortController().signal, deliver)).toBe('failed')
  expect(http).toHaveBeenCalledTimes(3)
  for (const [, init] of http.mock.calls)
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' })
  expect(deliver).toHaveBeenCalledExactlyOnceWith([{ startTime: 1204, endTime: 1205, text: 'Late' }])
})

it('confirms every part, including parts with two known lines and extra lines in the reference', async () => {
  const { player } = fixture()
  const partial = [
    ...native,
    { startTime: 601, endTime: 602, text: 'Here' },
    { startTime: 603, endTime: 604, text: 'There' },
  ]
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(reference + '\n\n00:00:05.100 --> 00:00:06.100\nMore'))
    .mockResolvedValueOnce(new Response('WEBVTT\n\n00:10:06.100 --> 00:10:07.100\nHidden'))
    .mockResolvedValueOnce(new Response(late))
  vi.stubGlobal('fetch', http)
  const lines: string[] = []
  const plan = transcriptPlan(player, track, partial)!
  const status = await readTranscript(plan, partial, new AbortController().signal, (rows) => {
    lines.push(...rows.map((row) => row.text))
  })
  expect(lines).toEqual(['More', 'Hidden', 'Late'])
  expect(status).toBe('complete')
})

it('stays on the native transcript when timing cannot be calibrated', async () => {
  const { player } = fixture()
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(late))
  vi.stubGlobal('fetch', http)
  const deliver = vi.fn()
  await readTranscript(
    transcriptPlan(player, track, native)!,
    native,
    new AbortController().signal,
    deliver,
  )
  expect(http).toHaveBeenCalledTimes(1)
  expect(deliver).not.toHaveBeenCalled()
})

it.each([true, false])('reports final HLS coverage without adding phantom rows (offline: %s)', async (offline) => {
  const { player } = fixture()
  const http = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(reference))
    .mockResolvedValueOnce(offline ? new Response(null, { status: 503 }) : new Response('WEBVTT\n\n'))
    .mockResolvedValueOnce(new Response(late))
  vi.stubGlobal('fetch', http)
  const emit = vi.fn()
  const stop = observeKinoTrack(player, emit)
  try {
    await vi.waitFor(() => expect(emit).toHaveBeenCalledTimes(3))
    expect(emit.mock.calls[1]![0].rows).toEqual([{ startTime: 1204, endTime: 1205, text: 'Late' }])
    expect(emit.mock.calls[2]![0]).toEqual({
      trackId: emit.mock.calls[0]![0].trackId,
      language: 'eng',
      supplemental: true,
      rows: [],
      ...(offline ? { loadFailed: true } : { complete: true }),
    })
  } finally {
    stop()
  }
})

it('defers requests until opening the panel and cancels outstanding work on close', async () => {
  const { player } = fixture()
  let open = false
  player.hasAttribute = () => open
  const http = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(reference))
  vi.stubGlobal('fetch', http)
  const emit = vi.fn()
  const stop = observeKinoTrack(player, emit)
  try {
    expect(http).not.toHaveBeenCalled()
    open = true
    player.dispatchEvent(new Event('text-track-change'))
    await Promise.resolve()
    expect(http).toHaveBeenCalledTimes(1)
    open = false
    player.dispatchEvent(new Event('text-track-change'))
    await Promise.resolve()
    expect(http.mock.calls[0]![1]?.signal?.aborted).toBe(true)
    expect(emit).toHaveBeenCalledTimes(1)
  } finally {
    stop()
  }
})
