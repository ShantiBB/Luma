import { afterEach, expect, it, vi } from 'vitest'
import { defaults } from '../src/library/settings'
import type { PlatformAdapter, TrackSnapshot } from '../src/platforms/adapter'
import { kinoWatch } from '../src/platforms/kino-watch'
import { createSession } from '../src/session/session'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup(seek = true) {
  vi.useFakeTimers()
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  vi.stubGlobal('chrome', {
    runtime: { id: 'luma', sendMessage: async () => ({ phrases: [] }) },
    storage: { local: { onChanged: { addListener: vi.fn(), removeListener: vi.fn() } } },
  })
  const video = Object.assign(new EventTarget(), {
    paused: false,
    currentTime: 1.5,
    pause() {
      this.paused = true
    },
  })
  let update!: (snapshot: TrackSnapshot | null) => void
  const adapter: PlatformAdapter = {
    ...kinoWatch,
    capabilities: { ...kinoWatch.capabilities, seek },
    subscribe(_, receive) {
      update = receive
      return () => {}
    },
  }
  const session = createSession(
    adapter,
    { player: {} as HTMLElement, video: video as unknown as HTMLVideoElement, videoId: 'kino.watch/test' },
    defaults,
  )
  update({
    trackId: 'en',
    language: 'eng',
    rows: [
      { startTime: 1, endTime: 2, text: 'First' },
      { startTime: 2, endTime: 3, text: 'Second' },
      { startTime: 4, endTime: 5, text: 'Third' },
    ],
  })
  return { video, session, update }
}

it('steps from the pinned phrase even when the playback clock has entered the next one', () => {
  const { video, session } = setup()
  const { getState, subscribe } = session.store
  session.hover(getState().active[0]!)
  const publish = vi.fn()
  subscribe(publish)
  video.currentTime = 1.8
  video.dispatchEvent(new Event('timeupdate'))
  expect(publish).not.toHaveBeenCalled()
  video.currentTime = 2.03
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(true)
  expect(getState()).toMatchObject({ active: [{ text: 'First' }], canPrevious: false, canNext: true })
  session.hover(null)
  session.stepPhrase('next')
  expect(video.currentTime).toBe(2)
  expect(getState()).toMatchObject({ active: [{ text: 'Second' }], canPrevious: true, canNext: true })
  session.stepPhrase('next')
  session.stepPhrase('next')
  expect(video.currentTime).toBe(4)
  expect(getState().canNext).toBe(false)
  session.stepPhrase('previous')
  expect(video.currentTime).toBe(2)
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(true)
  session.dispose()
})

it('confirms completeness only for the current track and keeps it through native updates', () => {
  const { session, update } = setup()
  const { getState } = session.store
  const track = { trackId: 'en', language: 'eng', rows: [] }
  const done = { ...track, supplemental: true, complete: true } as const
  expect(getState().complete).toBe(false)
  update(done)
  expect(getState().complete).toBe(true)
  update(track)
  expect(getState().complete).toBe(true)
  update({ ...track, trackId: 'second' })
  expect(getState().complete).toBe(false)
  update(done)
  expect(getState().complete).toBe(false)
  update({ ...track, complete: true })
  expect(getState().complete).toBe(true)
  update(null)
  expect(getState().complete).toBe(false)
  session.dispose()
})

it('disables steps when the track disappears or the platform cannot seek', () => {
  for (const seek of [true, false]) {
    const { video, session, update } = setup(seek)
    if (seek) update(null)
    expect(session.store.getState()).toMatchObject({ canPrevious: false, canNext: false })
    session.stepPhrase('next')
    expect(video.currentTime).toBe(1.5)
    session.dispose()
  }
})

it('follows the hovered speaker through a correction, end pause and pinned text update', () => {
  const { video, session, update } = setup()
  const { getState } = session.store
  const rows = [
    { id: 'a', startTime: 1, endTime: 3, text: 'First' },
    { id: 'b', startTime: 1.25, endTime: 3.25, text: 'Second' },
  ]
  const refresh = () => update({ trackId: 'overlap', language: 'eng', rows })
  refresh()
  session.hover(getState().active[0]!)
  session.hover(getState().active[1]!)
  expect(getState().panelCue?.text).toBe('Second')
  rows[1]!.text = 'Corrected'
  refresh()
  video.currentTime = 3
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
  video.currentTime = 3.25
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(true)
  expect(getState().active).toEqual([{ startMs: 1250, endMs: 3250, text: 'Corrected' }])
  rows[1]!.text = 'Final correction'
  refresh()
  expect(getState().active[0]?.text).toBe('Final correction')
  session.dispose()
})
