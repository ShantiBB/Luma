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
    async play() {
      this.paused = false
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

function speakingPlayer() {
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => [{ lang: 'ru-RU', localService: true }],
    speak: vi.fn<(utterance: SpeechSynthesisUtterance) => void>(),
    cancel: vi.fn(),
  })
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', class {})
  const player = setup()
  const speak = () => {
    player.session.speech.toggle('line', 'Первая', 'ru')
    return synth.speak.mock.lastCall![0]
  }
  return { ...player, synth, speak }
}

it('resumes only a video paused for speech, even on a synthesis error', () => {
  const { session, video, speak } = speakingPlayer()
  const first = speak()
  expect(video.paused).toBe(true)
  expect(session.store.getState().speaking).toBe('line')
  first.onerror!({} as SpeechSynthesisErrorEvent)
  expect(video.paused).toBe(false)
  expect(session.store.getState()).toMatchObject({ speaking: null, notices: [{ code: 'speechFailed' }] })
  video.pause()
  speak().onend!({} as SpeechSynthesisEvent)
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(true)
  session.dispose()
})

it('holds the pinned subtitle until speech ends and honors the hover resume delay', () => {
  const { session, video, speak } = speakingPlayer()
  session.hover(session.store.getState().active[0]!)
  video.currentTime = 2.01
  video.dispatchEvent(new Event('timeupdate'))
  const line = speak()
  session.hover(null)
  vi.advanceTimersByTime(500)
  expect(video.paused).toBe(true)
  expect(session.store.getState().active[0]?.text).toBe('First')
  line.onend!({} as SpeechSynthesisEvent)
  vi.advanceTimersByTime(299)
  expect(video.paused).toBe(true)
  vi.advanceTimersByTime(1)
  expect(video.paused).toBe(false)
  session.dispose()
})

it('respects immediate hover when the pointer enters a cue during sidebar speech', () => {
  const { session, video, speak } = speakingPlayer()
  session.configure({ ...defaults, pause: 'now' })
  const line = speak()
  session.hover(session.store.getState().active[0]!)
  line.onend!({} as SpeechSynthesisEvent)
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(true)
  session.hover(null)
  vi.advanceTimersByTime(300)
  expect(video.paused).toBe(false)
  session.dispose()
})

it('keeps the end-of-line pause armed when hovering during sidebar speech', () => {
  const { session, video, speak } = speakingPlayer()
  const line = speak()
  session.hover(session.store.getState().active[0]!)
  line.onend!({} as SpeechSynthesisEvent)
  expect(video.paused).toBe(false)
  video.currentTime = 2.01
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(true)
  expect(session.store.getState().active[0]?.text).toBe('First')
  session.dispose()
})

it('stops speech on a seek, track change or disposal without starting the next video', () => {
  const { session, video, update, synth, speak } = speakingPlayer()
  speak()
  session.stepPhrase('next')
  expect(session.store.getState().speaking).toBeNull()
  speak()
  update({ trackId: 'ru', language: 'rus', rows: [] })
  expect(session.store.getState().speaking).toBeNull()
  const last = speak()
  session.dispose()
  last.onend!({} as SpeechSynthesisEvent)
  vi.advanceTimersByTime(600)
  expect(synth.cancel).toHaveBeenCalledTimes(3)
  expect(video.paused).toBe(true)
})

it('keeps native captions hidden around cue boundaries without extending the displayed text', async () => {
  const { session, video, update } = setup()
  function seek(currentTime: number) {
    video.currentTime = currentTime
    video.dispatchEvent(new Event('timeupdate'))
    return session.store.getState()
  }
  expect(seek(1.9)).toMatchObject({ active: [{ text: 'First' }], hideNativeCaptions: true })
  expect(seek(2)).toMatchObject({ active: [{ text: 'Second' }], hideNativeCaptions: true })
  expect(seek(3)).toMatchObject({ active: [], hideNativeCaptions: true })
  expect(seek(3.1)).toMatchObject({ active: [], hideNativeCaptions: true })
  expect(seek(3.5)).toMatchObject({ active: [], hideNativeCaptions: false })
  expect(seek(3.9)).toMatchObject({ active: [], hideNativeCaptions: true })
  expect(seek(4)).toMatchObject({ active: [{ text: 'Third' }], hideNativeCaptions: true })
  update(null)
  expect(session.store.getState()).toMatchObject({ active: [], hideNativeCaptions: false })
  session.dispose()
})

it('locks only pending stars, skips duplicate clicks and applies full favorite lists in order', async () => {
  const { session } = setup()
  await vi.advanceTimersByTimeAsync(0)
  const { getState } = session.store
  const [first, second] = getState().rows
  const response = Promise.withResolvers<unknown>()
  const send = vi.fn().mockReturnValueOnce(response.promise).mockResolvedValue({ phrases: [first, second] })
  chrome.runtime.sendMessage = send
  const one = session.togglePhrase(first!)
  expect(getState().savingPhrases).toEqual(new Set(['1000:2000']))
  const duplicate = session.togglePhrase({ ...first!, text: 'Corrected' })
  const two = session.togglePhrase(second!)
  await vi.advanceTimersByTimeAsync(0)
  expect(getState().savingPhrases).toEqual(new Set(['1000:2000', '2000:3000']))
  expect(send).toHaveBeenCalledTimes(1)
  response.resolve({ phrases: [first] })
  await Promise.all([one, duplicate, two])
  expect(send).toHaveBeenCalledTimes(2)
  expect(send.mock.calls.map(([request]) => request.cue)).toEqual([first, second])
  expect(getState().phrases).toEqual([first, second])
  expect(getState().savingPhrases).toEqual(new Set())
  session.dispose()
})

it('distinguishes a full store from other phrase write failures even with notices turned off', async () => {
  const { session, video } = setup()
  session.configure({ ...defaults, infoNotifications: false })
  await vi.advanceTimersByTimeAsync(0)
  const cue = session.store.getState().active[0]!
  chrome.runtime.sendMessage = vi.fn().mockResolvedValueOnce({ error: 'space' }).mockResolvedValue({ error: true })
  await session.togglePhrase(cue)
  expect(session.store.getState().notices).toMatchObject([{ code: 'space', critical: true }])
  vi.advanceTimersByTime(4000)
  await session.togglePhrase(cue)
  expect(session.store.getState().notices).toMatchObject([{ code: 'saveFailed', critical: true }])
  expect(video.paused).toBe(false)
  session.dispose()
})

it('reports a subtitle load failure once for the current track while playback continues', () => {
  const { session, update, video } = setup()
  const failure: TrackSnapshot = { supplemental: true, trackId: 'en', language: 'eng', rows: [], loadFailed: true }
  update({ ...failure, trackId: 'previous' })
  expect(session.store.getState().notices).toEqual([])
  update(failure)
  expect(session.store.getState().notices).toMatchObject([{ code: 'subtitlesFailed', critical: true }])
  vi.advanceTimersByTime(4000)
  update(failure)
  expect(session.store.getState().notices).toEqual([])
  expect(video.paused).toBe(false)
  session.dispose()
})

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
