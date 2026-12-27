// Only send an error code across the extension boundary. Dexie can wrap
// IndexedDB's DOMException in its own error.
export function storageFailure(error: unknown) {
  const cause = error as { name?: string; inner?: { name?: string } } | undefined
  return cause?.name === 'QuotaExceededError' || cause?.inner?.name === 'QuotaExceededError'
    ? 'space'
    : 'storage'
}

export function libraryError(response?: { error?: unknown }) {
  return response?.error === 'space'
    ? new DOMException('storage-full', 'QuotaExceededError')
    : new Error('library-unavailable')
}
