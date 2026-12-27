import { Dexie } from 'dexie'
import { providers, keyProviders, type KeyProvider as Provider } from './model'

type Credential = {
  provider: Provider
  key: CryptoKey
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()
class VaultError extends Error {}

// One service worker handles all popup edits. Order them before Web Crypto starts,
// so a slow save cannot undo a later removal. Never retain a decrypted result.
let pending = Promise.resolve()

function serial<A extends unknown[], R>(operation: (...args: A) => Promise<R>) {
  return (...args: A) => {
    const result = pending
      .then(() => operation(...args))
      .catch((error: unknown) => {
        if (error instanceof VaultError) throw error
        throw new Error('storage')
      })
    pending = result.then(
      () => undefined,
      () => undefined,
    )
    return result
  }
}

function checkProvider(provider: Provider) {
  if (!keyProviders.includes(provider)) throw new VaultError('missing-key')
}

// Keep credentials outside the dictionary database and chrome.storage.
// A key and its encrypted value are cloned atomically in one IndexedDB row.
export function createVault(name = 'luma-translators') {
  const db = new Dexie(name)
  db.version(1).stores({ credentials: 'provider' })
  const credentials = db.table<Credential, Provider>('credentials')

  return {
    status: serial(async () => {
      const saved = await credentials.toCollection().primaryKeys()
      return {
        configured: providers.some((provider) => saved.includes(provider)),
        microsoft: saved.includes('microsoft'),
        deepl: saved.includes('deepl'),
        google: saved.includes('google'),
        yandex: saved.includes('yandex'),
      }
    }),
    get: serial(async (provider: Provider) => {
      checkProvider(provider)
      const row = await credentials.get(provider)
      if (!row) return
      const data = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: row.iv, additionalData: encoder.encode(provider) },
        row.key,
        row.ciphertext,
      )
      return decoder.decode(data)
    }),
    save: serial(async (provider: Provider, value: string) => {
      checkProvider(provider)
      if (typeof value !== 'string' || !value.trim()) throw new VaultError('missing-key')
      const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
        'encrypt',
        'decrypt',
      ])
      const iv = crypto.getRandomValues(new Uint8Array(12))
      const ciphertext = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: encoder.encode(provider) },
        key,
        encoder.encode(value.trim()),
      )
      await credentials.put({ provider, key, iv, ciphertext })
    }),
    remove: serial(async (provider: Provider) => {
      checkProvider(provider)
      await credentials.delete(provider)
    }),
    clear: serial(async () => credentials.clear()),
    close: () => db.close(),
  }
}
