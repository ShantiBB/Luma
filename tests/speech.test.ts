import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSpeech } from '../src/playback/speech'

const english = { lang: 'en-GB', localService: true }
const russian = { lang: 'ru-RU', localService: true }

function setup(voices = [english, russian]) {
  const synth = Object.assign(new EventTarget(), {
    getVoices: () => voices,
    speak: vi.fn<(utterance: SpeechSynthesisUtterance) => void>(),
    cancel: vi.fn(),
    speaking: false,
    pending: false,
  })
  vi.stubGlobal('speechSynthesis', synth)
  vi.stubGlobal('SpeechSynthesisUtterance', class {
    constructor(public text: string) {}
  })
  const changed = vi.fn()
  const speech = createSpeech(changed)
  const utterance = () => synth.speak.mock.lastCall![0]
  return { synth, changed, speech, utterance }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('waits for local voices, reads the requested text once and releases the active button on end', () => {
  const voices = [english, { lang: 'ru-RU', localService: false }]
  const { synth, speech, changed, utterance } = setup(voices)
  speech.toggle('line', 'Добрый день!', 'ru')
  expect(synth.speak).not.toHaveBeenCalled()
  voices.push(russian)
  synth.dispatchEvent(new Event('voiceschanged'))
  synth.dispatchEvent(new Event('voiceschanged'))
  expect(synth.speak).toHaveBeenCalledTimes(1)
  expect(utterance()).toMatchObject({ text: 'Добрый день!', lang: 'ru-RU', voice: russian })
  utterance().onend!({} as SpeechSynthesisEvent)
  vi.runAllTimers()
  expect(changed.mock.calls).toEqual([['line'], [null, undefined]])
  expect(speech.active).toBe(false)
  expect(synth.cancel).not.toHaveBeenCalled()
})

it('never sends text to a remote voice or silently uses a different language', () => {
  const { speech, synth, changed } = setup([english, { lang: 'ru-RU', localService: false }])
  speech.toggle('line', 'Привет!', 'ru')
  vi.runAllTimers()
  expect(changed).toHaveBeenLastCalledWith(null, 'noRussianVoice')
  expect(synth.speak).not.toHaveBeenCalled()
  expect(synth.cancel).not.toHaveBeenCalled()
})

it('cancels a pending voice lookup without interrupting other speech', () => {
  const voices: typeof english[] = []
  const { speech, synth, changed } = setup(voices)
  speech.toggle('word', 'welcome', 'en')
  speech.stop('word')
  voices.push(english)
  synth.dispatchEvent(new Event('voiceschanged'))
  vi.runAllTimers()
  expect(changed.mock.calls).toEqual([['word'], [null]])
  expect(synth.speak).not.toHaveBeenCalled()
  expect(synth.cancel).not.toHaveBeenCalled()
})

it('does not queue behind speech started on the page while voices were loading', () => {
  const voices: typeof english[] = []
  const { speech, synth, changed } = setup(voices)
  speech.toggle('word', 'book', 'en')
  synth.speaking = true
  voices.push(english)
  synth.dispatchEvent(new Event('voiceschanged'))
  expect(synth.speak).not.toHaveBeenCalled()
  expect(synth.cancel).not.toHaveBeenCalled()
  expect(changed).toHaveBeenLastCalledWith(null, 'speechFailed')
})

it('switches buttons without resuming in between and ignores late events for a cancelled word', () => {
  const { speech, synth, changed, utterance } = setup()
  speech.toggle('word', 'book', 'en')
  const previous = utterance()
  expect(previous.lang).toBe('en-GB')
  speech.toggle('meaning', 'книга', 'ru')
  previous.onerror!({} as SpeechSynthesisErrorEvent)
  speech.stop('word')
  expect(speech.active).toBe(true)
  expect(changed.mock.calls).toEqual([['word'], ['meaning']])
  speech.toggle('meaning', 'книга', 'ru')
  expect(synth.cancel).toHaveBeenCalledTimes(2)
  expect(speech.active).toBe(false)
})

it('handles missing synthesis and leaves a busy page queue alone', () => {
  const { speech, synth, changed } = setup()
  synth.speaking = true
  speech.toggle('word', 'hello', 'en')
  expect(synth.cancel).not.toHaveBeenCalled()
  expect(synth.speak).not.toHaveBeenCalled()
  vi.stubGlobal('speechSynthesis', undefined)
  speech.toggle('word', 'hello', 'en')
  expect(changed.mock.calls).toEqual([[null, 'speechFailed'], [null, 'speechFailed']])
})

it('releases playback on a system error, a thrown exception or a missing completion event', () => {
  const { speech, synth, changed, utterance } = setup()
  speech.toggle('word', 'hello', 'en')
  utterance().onerror!({} as SpeechSynthesisErrorEvent)
  synth.speak.mockImplementationOnce(() => { throw new Error('Voice unavailable') })
  speech.toggle('word', 'hello', 'en')
  speech.toggle('word', 'hello', 'en')
  vi.runAllTimers()
  expect(changed.mock.calls.filter(([id]) => !id)).toEqual(Array(3).fill([null, 'speechFailed']))
  expect(synth.cancel).toHaveBeenCalledTimes(1)
  expect(speech.active).toBe(false)
})
