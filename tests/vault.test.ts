import { expect, it } from 'vitest'
import { createVault } from '../src/translation/vault'

function area() {
  const data: Record<string, unknown> = {}
  return {
    data,
    async get(key: string) {
      return Object.hasOwn(data, key) ? { [key]: structuredClone(data[key]) } : {}
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, structuredClone(items))
    },
    async remove(key: string) {
      delete data[key]
    },
  }
}

function setup() {
  const storage = { local: area(), session: area() }
  return { ...storage, vault: createVault(storage) }
}

it('keeps secrets out of persistent storage and unlocks them again after a restart', async () => {
  const { local, session, vault } = setup()
  expect(await vault.status()).toEqual({ configured: false, unlocked: false, google: false, deepl: false })
  await vault.save('test-password-🌐', { google: 'fake-google', deepl: 'fake-deepl' })
  expect(await vault.status()).toEqual({ configured: true, unlocked: true, google: true, deepl: true })
  expect(JSON.stringify(local.data)).not.toMatch(/fake-|test-password/)
  expect(JSON.stringify(session.data)).not.toContain('test-password')
  const restarted = createVault({ local, session: area() })
  expect(await restarted.status()).toEqual({
    configured: true,
    unlocked: false,
    google: false,
    deepl: false,
  })
  expect(await restarted.get('google')).toBeUndefined()
  await restarted.unlock('test-password-🌐')
  expect(await restarted.get('deepl')).toBe('fake-deepl')
  expect(await restarted.get('google')).toBe('fake-google')
})

it('requires a password and at least one key, without imposing a minimum password length', async () => {
  const { vault } = setup()
  await expect(vault.save('', { google: 'fake' })).rejects.toThrow(/^password$/)
  await expect(vault.save('x', { deepl: '', google: '  ' })).rejects.toThrow(/^missing-key$/)
  expect((await vault.status()).configured).toBe(false)
  await vault.save('x', { google: ' fake-google ' })
  expect(await vault.get('google')).toBe('fake-google')
  expect(await vault.get('deepl')).toBeUndefined()
})

it('verifies the existing password even when saving from an unlocked session', async () => {
  const { vault, local } = setup()
  await vault.save('one', { deepl: 'fake-first' })
  const before = structuredClone(local.data)
  await expect(vault.save('two', { deepl: 'fake-replacement' })).rejects.toThrow(/^password$/)
  await expect(vault.unlock('')).rejects.toThrow(/^password$/)
  await expect(vault.unlock('wrong')).rejects.toThrow(/^password$/)
  expect(local.data).toEqual(before)
  expect(await vault.get('deepl')).toBe('fake-first')
})

it('retains existing keys on blank updates and generates a new salt and IV', async () => {
  const { local, vault } = setup()
  await vault.save('one', { deepl: 'fake-first' })
  const before = Object.values(local.data)[0] as Record<string, string>
  await vault.save('one', { deepl: '', google: 'fake-second' })
  await vault.save('one', {})
  const after = Object.values(local.data)[0] as Record<string, string>
  expect(after.salt).not.toEqual(before.salt)
  expect(after.iv).not.toEqual(before.iv)
  expect(await vault.get('deepl')).toBe('fake-first')
  expect(await vault.get('google')).toBe('fake-second')
})

it('locks all readers and resets only translator credentials', async () => {
  const { local, session, vault } = setup()
  const secondReader = createVault({ local, session })
  await local.set({ settings: 1 })
  await session.set({ unrelated: 2 })
  await vault.save('one', { deepl: 'fake-first' })
  expect(await secondReader.get('deepl')).toBe('fake-first')
  await vault.lock()
  expect(await secondReader.get('deepl')).toBeUndefined()
  expect(session.data).toEqual({ unrelated: 2 })
  await vault.unlock('one')
  await vault.reset()
  expect(local.data).toEqual({ settings: 1 })
  expect(session.data).toEqual({ unrelated: 2 })
  expect((await vault.status()).configured).toBe(false)
})

it('a later lock or reset wins even while the worker is still decrypting', async () => {
  const { local, session, vault } = setup()
  const other = createVault({ local, session })
  await vault.save('one', { google: 'fake' })
  await vault.lock()
  await Promise.all([vault.unlock('one'), other.lock()])
  expect(await vault.get('google')).toBeUndefined()
  await Promise.all([other.unlock('one'), vault.reset()])
  expect(local.data).toEqual({})
  expect(session.data).toEqual({})
})

it('redacts storage failures and allows subsequent commands', async () => {
  const { local, vault } = setup()
  const original = local.set
  local.set = async () => {
    throw new Error('injected storage error with a fake secret')
  }
  await expect(vault.save('one', { google: 'fake' })).rejects.toThrow(/^storage$/)
  local.set = original
  await vault.save('one', { google: 'fake' })
  expect(await vault.get('google')).toBe('fake')
})

it('does not silently overwrite a malformed existing entry', async () => {
  const { local, vault } = setup()
  await vault.save('one', { google: 'fake' })
  await vault.lock()
  const key = Object.keys(local.data)[0]!
  local.data[key] = null
  await expect(vault.save('two', { google: 'replacement' })).rejects.toThrow(/^storage$/)
  expect(local.data[key]).toBeNull()
  await vault.reset()
  expect((await vault.status()).configured).toBe(false)
})
