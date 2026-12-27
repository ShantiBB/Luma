import type { Provider } from './model'

type Keys = Partial<Record<Provider, string>>
type Envelope = { salt: string; iv: string; ciphertext: string }
class VaultError extends Error {}

interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>
  set(items: Record<string, unknown>): Promise<void>
  remove(key: string): Promise<void>
}

// v1 fixes the KDF parameters and the envelope format.
const name = 'luma.translators.v1'
const encoder = new TextEncoder()

function encode(bytes: Uint8Array) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''))
}

function decode(text: string) {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0))
}

async function derive(password: string, salt: string) {
  const material = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, [
    'deriveKey',
  ])
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: decode(salt), iterations: 600_000 },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

async function encrypt(password: string, keys: Keys): Promise<Envelope> {
  const salt = encode(crypto.getRandomValues(new Uint8Array(16)))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await derive(password, salt)
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoder.encode(JSON.stringify(keys)),
  )
  return { salt, iv: encode(iv), ciphertext: encode(new Uint8Array(data)) }
}

async function decrypt(password: string, record: Envelope): Promise<Keys> {
  const key = await derive(password, record.salt)
  const data = await crypto.subtle
    .decrypt({ name: 'AES-GCM', iv: decode(record.iv) }, key, decode(record.ciphertext))
    .catch((error: unknown) => {
      if (error instanceof DOMException && error.name === 'OperationError') throw new VaultError('password')
      throw error
    })
  return JSON.parse(new TextDecoder().decode(data))
}

// The service worker owns the vault. Share one queue across its callers and
// retain only a void completion promise, never a decrypted result.
const queues = new WeakMap<StorageArea, Promise<void>>()

export function createVault(
  { local, session }: { local: StorageArea; session: StorageArea } = chrome.storage,
) {
  function serial<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
    return (...args: A) => {
      const previous = queues.get(session) ?? Promise.resolve()
      const result = previous
        .then(() => operation(...args))
        .catch((error: unknown) => {
          if (error instanceof VaultError) throw error
          throw new Error('storage')
        })
      queues.set(
        session,
        result.then(
          () => undefined,
          () => undefined,
        ),
      )
      return result
    }
  }

  async function stored() {
    const record = (await local.get(name))[name] as Envelope | undefined
    if (record === undefined) return
    if (
      !record ||
      typeof record.ciphertext !== 'string' ||
      typeof record.salt !== 'string' ||
      typeof record.iv !== 'string' ||
      decode(record.salt).length !== 16 ||
      decode(record.iv).length !== 12
    ) {
      throw new VaultError('storage')
    }
    return record
  }

  async function current() {
    const record = await stored()
    const open = (await session.get(name))[name] as { salt: string; keys: Keys } | undefined
    return { configured: !!record, keys: record && open?.salt === record.salt ? open.keys : undefined }
  }

  return {
    status: serial(async () => {
      const { configured, keys } = await current()
      return { configured, unlocked: !!keys, deepl: !!keys?.deepl, google: !!keys?.google }
    }),
    get: serial(async (provider: Provider) => {
      return (await current()).keys?.[provider]
    }),
    lock: serial(() => session.remove(name)),
    reset: serial(async () => {
      await session.remove(name)
      await local.remove(name)
    }),
    save: serial(async (password: string, input: Keys) => {
      if (!password) throw new VaultError('password')
      const previous = await stored()
      const keys: Keys = previous ? await decrypt(password, previous) : {}
      for (const provider of ['deepl', 'google'] as const) {
        const key = input[provider]?.trim()
        if (key) keys[provider] = key
      }
      if (!keys.deepl && !keys.google) throw new VaultError('missing-key')
      const record = await encrypt(password, keys)
      await local.set({ [name]: record })
      await session.set({ [name]: { salt: record.salt, keys } })
    }),
    unlock: serial(async (password: string) => {
      if (!password) throw new VaultError('password')
      const record = await stored()
      if (!record) throw new VaultError('password')
      const keys = await decrypt(password, record)
      await session.set({ [name]: { salt: record.salt, keys } })
    }),
  }
}
