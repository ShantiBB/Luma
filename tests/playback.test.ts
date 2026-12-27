import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createPlayback } from '../src/playback/controller'
import type { Cue } from '../src/subtitles/timeline'

const cue = { startMs: 1000, endMs: 2000, text: 'Example' }

// Media commands change paused synchronously, but Chrome queues play/pause events.
class Video extends EventTarget {
  paused = false
  currentTime = 1.25
  playbackRate = 1

  pause() {
    if (this.paused) return
    this.paused = true
    this.queue('pause')
  }

  async play() {
    if (!this.paused) return
    this.paused = false
    this.queue('play')
  }

  queue(type: string) {
    setTimeout(() => this.dispatchEvent(new Event(type)), 0)
  }
}

function setup(pause: 'off' | 'now' | 'end') {
  const video = new Video()
  const pin = vi.fn<(cue: Cue | null) => void>()
  const error = vi.fn<(error: unknown) => void>()
  const playback = createPlayback(video as unknown as HTMLVideoElement, pin, error)
  playback.configure({ pause, resumeMs: 300, pauseAfterReplay: true })
  return { video, playback, pin, error }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('при мгновенной паузе запускает видео только после задержки вне строки', () => {
  const { video, playback } = setup('now')
  playback.hover(cue)
  expect(video.paused).toBe(true)
  playback.hover(null)
  vi.advanceTimersByTime(299)
  expect(video.paused).toBe(true)
  vi.advanceTimersByTime(1)
  expect(video.paused).toBe(false)
})

it('карточка и возврат указателя удерживают умную паузу', () => {
  const { video, playback } = setup('now')
  playback.hover(cue)
  playback.hover(null)
  vi.advanceTimersByTime(250)
  playback.dictionary(true)
  vi.advanceTimersByTime(500)
  expect(video.paused).toBe(true)
  playback.hover(cue)
  playback.dictionary(false)
  vi.advanceTimersByTime(500)
  expect(video.paused).toBe(true)
  playback.hover(null)
  vi.advanceTimersByTime(300)
  expect(video.paused).toBe(false)
})

it('ждёт конца строки по времени видео, удерживает текст и снимает его при продолжении', () => {
  const { video, playback, pin } = setup('end')
  playback.hover(cue)
  vi.advanceTimersByTime(900) // буферизация
  expect(video.paused).toBe(false)
  video.currentTime = 1.99
  video.playbackRate = 2
  video.dispatchEvent(new Event('ratechange'))
  expect(video.paused).toBe(false)
  video.currentTime = 2
  vi.advanceTimersByTime(15)
  expect(video.paused).toBe(true)
  expect(pin).toHaveBeenLastCalledWith(cue)
  playback.hover(null)
  vi.advanceTimersByTime(300)
  expect(pin).toHaveBeenLastCalledWith(null)
  expect(video.paused).toBe(false)
})

it('выход со строки до её окончания отменяет остановку, если карточка закрыта', () => {
  const { video, playback } = setup('end')
  playback.hover(cue)
  playback.dictionary(true)
  playback.hover(null)
  playback.dictionary(false)
  video.currentTime = 2
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
})

it('не отменяет ручную паузу после быстрого запуска и остановки до доставки событий', () => {
  const { video, playback } = setup('now')
  playback.hover(cue)
  playback.hover(null)
  void video.play()
  video.pause()
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(true)
})

it('повтор поверх видео останавливается в конце даже с выключенной умной паузой', () => {
  const { video, playback, pin } = setup('off')
  video.pause()
  playback.replay(cue, 'overlay')
  expect(video.currentTime).toBe(1)
  expect(video.paused).toBe(false)
  vi.advanceTimersByTime(1)
  video.currentTime = 2
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(true)
  expect(pin).toHaveBeenLastCalledWith(cue)
  void video.play()
  vi.advanceTimersByTime(1)
  expect(pin).toHaveBeenLastCalledWith(null)
})

it('переход из панели отменяет умную паузу до конца строки и следующего входа', () => {
  const { video, playback } = setup('now')
  playback.hover(cue)
  playback.hover(null)
  playback.replay(cue, 'sidebar')
  playback.hover(cue)
  expect(video.paused).toBe(false)
  video.currentTime = 2.01
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
  playback.hover(null)
  playback.hover({ ...cue, startMs: 2000, endMs: 3000 })
  expect(video.paused).toBe(true)
})

it('продолжает просмотр после повтора поверх видео при отключённой остановке', () => {
  const { video, playback } = setup('now')
  playback.configure({ pause: 'now', resumeMs: 200, pauseAfterReplay: false })
  playback.replay(cue, 'overlay')
  video.currentTime = 2.01
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
})

it('ручная пауза отменяет повтор, даже если пользователь сразу продолжил просмотр', () => {
  const { video, playback } = setup('off')
  playback.replay(cue, 'overlay')
  video.pause()
  void video.play()
  vi.advanceTimersByTime(1)
  video.currentTime = 2.1
  playback.sync()
  expect(video.paused).toBe(false)
})

it('при смене источника не запускает новое видео по оставшемуся таймеру', () => {
  const { video, playback } = setup('now')
  playback.hover(cue)
  playback.hover(null)
  video.currentTime = 0
  video.dispatchEvent(new Event('emptied'))
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(true)
})

it('закрепляет текущую строку в кадре до перерисовки на границе реплик', () => {
  const { video, playback, pin } = setup('end')
  playback.hover(cue)
  playback.sync()
  expect(video.paused).toBe(false)
  video.currentTime = 2
  playback.sync()
  expect(video.paused).toBe(true)
  expect(pin).toHaveBeenLastCalledWith(cue)
})

it('переход к другой реплике снимает закрепление и отменяет отложенное продолжение', () => {
  const { video, playback, pin } = setup('end')
  playback.hover(cue)
  video.currentTime = 2
  playback.sync()
  playback.hover(null)
  playback.seek(4500)
  vi.advanceTimersByTime(600)
  expect(pin).toHaveBeenLastCalledWith(null)
  expect(video.currentTime).toBe(4.5)
  expect(video.paused).toBe(true)
})

it('переход сохраняет воспроизведение и отменяет остановку предыдущего повтора', () => {
  const { video, playback } = setup('off')
  playback.replay(cue, 'overlay')
  playback.seek(3500)
  playback.sync()
  expect(video.currentTime).toBe(3.5)
  expect(video.paused).toBe(false)
  playback.dispose()
  playback.seek(1000)
  expect(video.currentTime).toBe(3.5)
})

it('выключение умной паузы отменяет ожидаемую остановку', () => {
  const { video, playback } = setup('end')
  playback.hover(cue)
  playback.configure({ pause: 'off', resumeMs: 300, pauseAfterReplay: true })
  video.currentTime = 2
  vi.advanceTimersByTime(600)
  expect(video.paused).toBe(false)
})

it('перемотка внутри фразы пересчитывает остановку, а за её пределы отменяет повтор', () => {
  const { video, playback } = setup('off')
  playback.replay(cue, 'overlay')
  video.currentTime = 1.99
  video.dispatchEvent(new Event('seeking'))
  video.dispatchEvent(new Event('seeked'))
  video.currentTime = 2
  vi.advanceTimersByTime(20)
  expect(video.paused).toBe(true)
  playback.replay(cue, 'overlay')
  video.currentTime = 12
  video.dispatchEvent(new Event('seeking'))
  video.dispatchEvent(new Event('seeked'))
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
})

it('при отключении снимает закрепление, отменяет таймеры и оставляет позицию видео', () => {
  const { video, playback, pin } = setup('end')
  playback.hover(cue)
  video.currentTime = 2
  video.dispatchEvent(new Event('timeupdate'))
  playback.hover(null)
  playback.dispose()
  vi.advanceTimersByTime(600)
  expect(video.currentTime).toBe(2)
  expect(video.paused).toBe(true)
  expect(pin).toHaveBeenLastCalledWith(null)
  pin.mockClear()
  video.dispatchEvent(new Event('seeking'))
  playback.replay(cue, 'overlay')
  expect(video.currentTime).toBe(2)
  expect(pin).not.toHaveBeenCalled()
})

it('ошибка запуска повтора не оставляет скрытую остановку следующего просмотра', async () => {
  const { video, playback, error } = setup('off')
  video.pause()
  vi.advanceTimersByTime(1)
  const failure = new DOMException('Playback blocked', 'NotAllowedError')
  vi.spyOn(video, 'play').mockRejectedValueOnce(failure)
  playback.replay(cue, 'overlay')
  await vi.advanceTimersByTimeAsync(1)
  expect(error).toHaveBeenCalledWith(failure)
  await video.play()
  video.currentTime = 2.01
  video.dispatchEvent(new Event('timeupdate'))
  expect(video.paused).toBe(false)
})
