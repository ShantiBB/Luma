import { afterEach, expect, it, vi } from 'vitest'
import {
  defaults, observeSettings, playerDefaults, readSettingsSnapshot, resetPlayerSettings, savePlayerSettings,
} from '../src/library/settings'
import type { Site } from '../src/library/sites'

afterEach(() => {
  vi.unstubAllGlobals()
})

function setup(site?: Site) {
  const runtime = { id: 'luma' as string | undefined }
  const get = vi.fn(async () => defaults)
  const onChanged = { addListener: vi.fn(), removeListener: vi.fn() }
  vi.stubGlobal('chrome', { runtime, storage: { local: { get, onChanged } } })
  const update = vi.fn()
  const stop = observeSettings(update, site)
  // Chrome may have queued this notification before the old player disconnected.
  const notify = onChanged.addListener.mock.calls[0]![0]
  return { runtime, get, update, stop, onChanged, notify }
}

it('observes changes to this player and global preferences without reloading for the other player', async () => {
  const { get, update, notify, stop } = setup('kino.watch')
  await Promise.resolve()
  notify({ 'player.youtube.com.subtitleSize': { newValue: 38 } })
  expect(get).toHaveBeenCalledTimes(1)
  const saved = { ...defaults, subtitleSize: 44, 'player.kino.watch.subtitleSize': 18 }
  get.mockResolvedValue(saved)
  notify({ 'player.kino.watch.subtitleSize': { newValue: 18 } })
  await Promise.resolve()
  expect(update).toHaveBeenLastCalledWith({ ...defaults, subtitleSize: 18 })
  get.mockResolvedValue({ ...saved, uiTheme: 'light' })
  notify({ uiTheme: { newValue: 'light' } })
  await Promise.resolve()
  expect(update).toHaveBeenLastCalledWith({ ...defaults, subtitleSize: 18, uiTheme: 'light' })
  stop()
})

it('keeps independent edits, including empty shortcuts and zero delays, when one profile resets', async () => {
  const original = { subtitleFont: 'Georgia', resumeMs: 200, panelOpen: true, 'kino.watch': false }
  const stored = { ...original }
  const get = async () => ({ ...stored })
  const set = async (patch: object) => { Object.assign(stored, patch) }
  vi.stubGlobal('chrome', { storage: { local: { get, set } } })
  await Promise.all([
    savePlayerSettings('youtube.com', { resumeMs: 0, panelOpen: false }),
    savePlayerSettings('youtube.com', { previousHotkey: '' }),
    savePlayerSettings('kino.watch', { subtitleFont: 'Arial' }),
  ])
  expect((await readSettingsSnapshot()).profiles).toEqual({
    'kino.watch': { ...playerDefaults, subtitleFont: 'Arial', resumeMs: 200, panelOpen: true },
    'youtube.com': { ...playerDefaults, subtitleFont: 'Georgia', resumeMs: 0, previousHotkey: '' },
  })
  await resetPlayerSettings('kino.watch')
  expect(stored).toMatchObject(original)
  expect((await readSettingsSnapshot()).profiles).toEqual({
    'kino.watch': playerDefaults,
    'youtube.com': { ...playerDefaults, subtitleFont: 'Georgia', resumeMs: 0, previousHotkey: '' },
  })
})

it('ignores a queued settings event after Chrome revokes the tab, even before teardown', async () => {
  const { runtime, get, update, stop, onChanged, notify } = setup()
  await Promise.resolve()
  expect(update).toHaveBeenCalledWith(defaults)
  runtime.id = undefined
  notify({ pause: { newValue: 'now' } })
  stop()
  expect(get).toHaveBeenCalledTimes(1)
  expect(onChanged.removeListener).not.toHaveBeenCalled()
})

it('stops queued notifications and pending results after a normal unsubscribe', async () => {
  const { get, update, stop, onChanged, notify } = setup()
  stop()
  notify({ enabled: { newValue: false } })
  await Promise.resolve()
  expect(onChanged.removeListener).toHaveBeenCalledWith(notify)
  expect(get).toHaveBeenCalledTimes(1)
  expect(update).not.toHaveBeenCalled()
})

it('handles a read rejected during an extension reload without reapplying settings', async () => {
  const { get, update, stop, notify } = setup()
  await Promise.resolve()
  get.mockRejectedValueOnce(new Error('Extension context invalidated.'))
  notify({ pause: { newValue: 'off' } })
  await Promise.resolve()
  expect(update).toHaveBeenCalledTimes(1)
  stop()
})

it('tolerates revoked listener access during teardown but reports unrelated errors', () => {
  const first = setup()
  first.onChanged.removeListener.mockImplementationOnce(() => {
    throw new Error('Extension context invalidated.')
  })
  expect(first.stop).not.toThrow()
  const second = setup()
  second.onChanged.removeListener.mockImplementationOnce(() => {
    throw new Error('Unexpected storage failure')
  })
  expect(second.stop).toThrow('Unexpected storage failure')
})

it('applies new settings only to the current observer after a player restart', async () => {
  const { get, update, stop, notify, onChanged } = setup()
  await Promise.resolve()
  stop()
  const next = vi.fn()
  const unsubscribe = observeSettings(next)
  await Promise.resolve()
  const current = onChanged.addListener.mock.calls[1]![0]
  const changed = { ...defaults, enabled: false }
  get.mockResolvedValue(changed)
  notify({ enabled: { newValue: false } })
  current({ enabled: { newValue: false } })
  await Promise.resolve()
  expect(update).toHaveBeenCalledTimes(1)
  expect(next).toHaveBeenLastCalledWith(changed)
  expect(get).toHaveBeenCalledTimes(3)
  unsubscribe()
})
