import { afterEach, expect, it, vi } from 'vitest'
import { defaults } from '../src/library/settings'
import { createNotifications, type Notice } from '../src/session/notifications'

afterEach(() => vi.useRealTimers())

function setup(infoNotifications = true) {
  vi.useFakeTimers()
  let visible: Notice[] = []
  const notices = createNotifications({ ...defaults, infoNotifications }, (items) => { visible = items })
  return { notices, shown: () => visible.map((item) => item.code) }
}

const backup = { text: 'Резерв', provider: 'google', cached: false, primaryError: 'quota' } as const
const primary = { text: 'Основной', provider: 'deepl', cached: false } as const

it('treats a full cache as one incident until a later write succeeds', () => {
  const { notices, shown } = setup()
  notices.translation('line', { ...primary, storageFull: true })
  expect(shown()).toEqual(['space'])
  vi.advanceTimersByTime(4000)
  notices.translation('word', { ...primary, cached: true })
  notices.translation('word', { ...primary, storageFull: true })
  expect(shown()).toEqual([])
  notices.translation('line', primary)
  expect(shown()).toEqual([])
  notices.translation('line', { ...primary, storageFull: true })
  expect(shown()).toEqual(['space'])
})

it('hides information immediately on opt-out, preserves errors, and cancels timers on disposal', () => {
  const { notices, shown } = setup()
  notices.translation('line', { ...backup, primaryError: 'denied' })
  expect(shown()).toEqual(['invalidKey', 'backup'])
  notices.configure({ ...defaults, infoNotifications: false })
  expect(shown()).toEqual(['invalidKey'])
  notices.show('subtitlesFailed')
  expect(shown()).toEqual(['invalidKey', 'subtitlesFailed'])
  notices.dispose()
  expect(vi.getTimerCount()).toBe(0)
  notices.translation('line', { error: 'offline' })
  expect(vi.getTimerCount()).toBe(0)
})

it('keeps critical notices enabled and suppresses repeated failures until recovery', () => {
  const { notices, shown } = setup(false)
  notices.translation('line', backup)
  expect(shown()).toEqual([])
  notices.translation('line', { ...backup, primaryError: 'denied' })
  expect(shown()).toEqual(['invalidKey'])
  vi.advanceTimersByTime(4000)
  notices.translation('line', { ...backup, primaryError: 'denied' })
  expect(shown()).toEqual([])
  notices.translation('line', primary)
  expect(shown()).toEqual([])
  notices.translation('line', { error: 'temporary' })
  expect(shown()).toEqual(['translationFailed'])
  vi.advanceTimersByTime(4000)
  notices.translation('line', { error: 'temporary' })
  expect(shown()).toEqual([])
  notices.translation('line', primary)
  notices.translation('line', { error: 'temporary' })
  expect(shown()).toEqual(['translationFailed'])
})

it('shows one four-second quota notice per outage and waits for a live primary response to recover', () => {
  const { notices, shown } = setup()
  notices.translation('line', backup)
  expect(shown()).toEqual(['quotaBackup'])
  vi.advanceTimersByTime(3999)
  notices.translation('line', backup)
  expect(shown()).toEqual(['quotaBackup'])
  vi.advanceTimersByTime(1)
  notices.translation('line', { ...primary, cached: true })
  notices.translation('line', backup)
  expect(shown()).toEqual([])
  notices.translation('line', primary)
  expect(shown()).toEqual(['restored'])
  vi.advanceTimersByTime(4000)
  notices.translation('line', primary)
  expect(shown()).toEqual([])
  notices.translation('line', backup)
  expect(shown()).toEqual(['quotaBackup'])
})
