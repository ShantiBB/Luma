import 'fake-indexeddb/auto'
import { Dexie } from 'dexie'
import { afterEach, expect, it, vi } from 'vitest'
import { createVault } from '../src/translation/vault'

const databases = new Set<{ close(): void }>()

afterEach(() => {
  vi.restoreAllMocks()
  for (const db of databases) db.close()
  databases.clear()
})

function setup() {
  const name = crypto.randomUUID()
  const open = () => {
    const vault = createVault(name)
    databases.add(vault)
    return vault
  }
  const inspect = async () => {
    const db = new Dexie(name)
    databases.add(db)
    await db.open()
    return db.table('credentials')
  }
  return { vault: open(), open, inspect }
}

it('restores saved providers without a password after a fresh browser session', async () => {
  const { vault, open } = setup()
  expect(await vault.status()).toEqual({
    configured: false,
    google: false,
    deepl: false,
    yandex: false,
    microsoft: false,
  })
  await vault.save('yandex', ' fake-yandex ')
  await vault.save('deepl', 'fake-deepl')
  vault.close()
  const restarted = open()
  expect(await restarted.status()).toEqual({
    configured: true,
    google: false,
    deepl: true,
    yandex: true,
    microsoft: false,
  })
  expect(await restarted.get('yandex')).toBe('fake-yandex')
  expect(await restarted.get('deepl')).toBe('fake-deepl')
  expect(await restarted.get('google')).toBeUndefined()
})

it('stores ciphertext with a non-extractable CryptoKey and never returns plaintext in status', async () => {
  const { vault, inspect } = setup()
  await vault.save('google', 'fake-google')
  const rows = await inspect()
  const record = await rows.get('google')
  expect(record.key.extractable).toBe(false)
  expect(record.ciphertext).toBeInstanceOf(ArrayBuffer)
  expect(new TextDecoder().decode(record.ciphertext)).not.toContain('fake-google')
  expect(JSON.stringify([record, await vault.status()])).not.toContain('fake-google')
  await vault.save('google', 'fake-google')
  const replacement = await rows.get('google')
  expect(replacement.iv).not.toEqual(record.iv)
  expect(new Uint8Array(replacement.ciphertext)).not.toEqual(new Uint8Array(record.ciphertext))
})

it('replaces and removes a single provider, never overwriting on blank input', async () => {
  const { vault, open } = setup()
  await vault.save('google', 'old')
  await vault.save('deepl', 'unchanged')
  await vault.save('google', 'new')
  await expect(vault.save('google', '  ')).rejects.toThrow(/^missing-key$/)
  const other = open()
  expect(await other.get('google')).toBe('new')
  await other.remove('google')
  expect(await vault.get('google')).toBeUndefined()
  expect(await vault.get('deepl')).toBe('unchanged')
  expect((await vault.status()).configured).toBe(true)
  await vault.remove('deepl')
  expect((await vault.status()).configured).toBe(false)
})

it('serializes competing writes and a later delete from another reader', async () => {
  const { vault, open } = setup()
  const other = open()
  await Promise.all([
    vault.save('google', 'first'),
    other.save('google', 'last'),
    vault.save('deepl', 'temp'),
    other.remove('deepl'),
  ])
  expect(await vault.get('google')).toBe('last')
  expect(await vault.get('deepl')).toBeUndefined()
})

it('redacts failures and keeps the previous key when replacement fails', async () => {
  const { vault } = setup()
  await vault.save('google', 'first')
  vi.spyOn(crypto.subtle, 'encrypt').mockRejectedValueOnce(new Error('private storage details'))
  await expect(vault.save('google', 'replacement')).rejects.toThrow(/^storage$/)
  expect(await vault.get('google')).toBe('first')
  await vault.save('google', 'later')
  expect(await vault.get('google')).toBe('later')
})

it('rejects unknown providers without creating any rows', async () => {
  const { vault } = setup()
  await expect(vault.save('unrecognized' as never, 'fake')).rejects.toThrow()
  expect((await vault.status()).configured).toBe(false)
})

it('keeps phrase translation keyless with only a dictionary key', async () => {
  const { vault } = setup()
  await vault.save('microsoft', 'fake')
  expect(await vault.status()).toMatchObject({ configured: false, microsoft: true })
})
