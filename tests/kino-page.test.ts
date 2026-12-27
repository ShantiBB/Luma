import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { observeKinoTrack, type KinoSnapshot } from '../src/platforms/kino-watch/page'
import { Timeline } from '../src/subtitles/timeline'

const cue = { startTime: 187.544289, endTime: 189.463289, text: 'First' }

function track() {
  return Object.assign(new EventTarget(), {
    language: 'eng',
    label: 'ENG #27',
    src: 'https://example.invalid/subtitles',
    cues: [{ ...cue, id: 'player-internal' }],
  })
}

function observe(player: EventTarget) {
  const snapshots: (KinoSnapshot | null)[] = []
  const stop = observeKinoTrack(player as HTMLElement, (value) => snapshots.push(value))
  return { snapshots, stop }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('передаёт текст и тайминги с локальным идентификатором вместо внутреннего ID плеера', () => {
  const selected = track()
  const textTracks = Object.assign(new EventTarget(), { selected })
  const { snapshots, stop } = observe(Object.assign(new EventTarget(), { textTracks }))
  expect(snapshots).toStrictEqual([
    { trackId: expect.any(String), language: 'eng', rows: [{ ...cue, id: expect.any(String) }] },
  ])
  expect(snapshots[0]?.rows[0]?.id).not.toBe('player-internal')
  stop()
})

it('обновляет реплики при коррекции, но не отправляет ту же дорожку на каждой смене активной строки', async () => {
  const selected = track()
  const textTracks = Object.assign(new EventTarget(), { selected })
  const { snapshots, stop } = observe(Object.assign(new EventTarget(), { textTracks }))
  selected.dispatchEvent(new Event('cue-change'))
  await Promise.resolve()
  expect(snapshots).toHaveLength(1)

  selected.cues[0]!.text = 'Corrected'
  selected.dispatchEvent(new Event('cue-change'))
  await Promise.resolve()
  expect(snapshots[0]?.rows).toEqual([{ ...cue, id: expect.any(String) }])
  expect(snapshots[1]).toEqual({
    trackId: snapshots[0]?.trackId,
    language: 'eng',
    rows: [{ ...cue, id: snapshots[0]?.rows[0]?.id, text: 'Corrected' }],
  })
  stop()
})

it('заменяет все версии реплики с одним ID и сохраняет второго говорящего с тем же интервалом', async () => {
  const selected = track()
  selected.cues.push({ ...cue, id: 'other', text: 'Same time.' })
  const player = Object.assign(new EventTarget(), { textTracks: { selected } })
  const timeline = new Timeline()
  const stop = observeKinoTrack(player as unknown as HTMLElement, (snapshot) => {
    if (snapshot) timeline.merge(snapshot.rows)
  })
  try {
    for (const text of ['Version A.', 'Version B.']) {
      selected.cues[0] = { ...selected.cues[0]!, text }
      selected.dispatchEvent(new Event('cue-change'))
      await Promise.resolve()
    }
    expect(timeline.cues).toHaveLength(2)
    expect(timeline.activeAt(188000).map((row) => row.text)).toEqual(['Version B.', 'Same time.'])
  } finally {
    stop()
  }
})

it('передаёт один снимок при пакетной подгрузке сегмента и учитывает удаление реплики', async () => {
  const selected = track()
  const textTracks = Object.assign(new EventTarget(), { selected })
  const { snapshots, stop } = observe(Object.assign(new EventTarget(), { textTracks }))
  for (const time of [600, 606, 610]) {
    selected.cues.push({ id: String(time), startTime: time, endTime: time + 1, text: 'Next' })
    selected.dispatchEvent(new Event('add-cue'))
  }
  await Promise.resolve()
  expect(snapshots.map((s) => s?.rows.length)).toEqual([1, 4])
  selected.cues.shift()
  selected.dispatchEvent(new Event('remove-cue'))
  await Promise.resolve()
  expect(snapshots[2]?.rows.map((r) => r.startTime)).toEqual([600, 606, 610])
  stop()
})

it('различает дорожки одного языка и узнаёт исходную дорожку после возврата', async () => {
  const first = track()
  const second = track()
  const textTracks = Object.assign(new EventTarget(), { selected: first })
  const player = Object.assign(new EventTarget(), { textTracks })
  const { snapshots, stop } = observe(player)
  textTracks.selected = second
  player.dispatchEvent(new Event('text-track-change'))
  await Promise.resolve()
  expect(snapshots).toHaveLength(2)
  expect(snapshots[1]?.trackId).not.toEqual(snapshots[0]?.trackId)

  second.cues[0]!.text = 'Other track'
  second.dispatchEvent(new Event('cue-change'))
  await Promise.resolve()
  expect(snapshots[2]?.rows[0]?.text).toBe('Other track')
  textTracks.selected = first
  textTracks.dispatchEvent(new Event('mode-change'))
  await Promise.resolve()
  expect(snapshots[3]).toStrictEqual(snapshots[0])
  stop()
})

it('находит лениво подключённую дорожку и обрабатывает отключение субтитров', async () => {
  const player = new EventTarget()
  const { snapshots, stop } = observe(player)
  expect(snapshots).toStrictEqual([null])
  const textTracks = Object.assign(new EventTarget(), {
    selected: track() as ReturnType<typeof track> | null,
  })
  Object.assign(player, { textTracks })
  await vi.advanceTimersByTimeAsync(5000)
  expect(snapshots).toHaveLength(2)
  expect(snapshots[1]?.rows).toStrictEqual([{ ...cue, id: expect.any(String) }])
  textTracks.selected = null
  textTracks.dispatchEvent(new Event('mode-change'))
  await Promise.resolve()
  expect(snapshots[2]).toBeNull()
  await vi.advanceTimersByTimeAsync(5000)
  expect(snapshots).toHaveLength(3)
  stop()
})

it('снимает отключённую дорожку, даже если плеер ещё не обновил выбор', async () => {
  const selected = Object.assign(track(), { mode: 'showing' })
  const textTracks = Object.assign(new EventTarget(), { selected })
  const { snapshots, stop } = observe(Object.assign(new EventTarget(), { textTracks }))
  selected.mode = 'disabled'
  selected.dispatchEvent(new Event('mode-change'))
  await Promise.resolve()
  expect(snapshots[1]).toBeNull()
  selected.mode = 'showing'
  selected.dispatchEvent(new Event('mode-change'))
  await Promise.resolve()
  expect(snapshots[2]).toStrictEqual(snapshots[0])
  stop()
})

it('после остановки отменяет проверку по таймеру и отложенные обновления', async () => {
  const selected = track()
  const textTracks = Object.assign(new EventTarget(), { selected })
  const player = Object.assign(new EventTarget(), { textTracks })
  const { snapshots, stop } = observe(player)
  selected.cues.pop()
  selected.dispatchEvent(new Event('remove-cue'))
  stop()
  player.dispatchEvent(new Event('text-track-change'))
  await vi.advanceTimersByTimeAsync(5000)
  expect(snapshots).toHaveLength(1)
  expect(vi.getTimerCount()).toBe(0)
})
