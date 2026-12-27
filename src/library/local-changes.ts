type Changes = Record<string, chrome.storage.StorageChange>

export function contextInvalidated(error: unknown) {
  return error instanceof Error && error.message === 'Extension context invalidated.'
}

// Chrome can revoke the bindings between an ID check and a listener operation.
export function withLiveContext(operation: () => void) {
  if (!chrome.runtime?.id) return
  try {
    operation()
  } catch (error) {
    if (!contextInvalidated(error)) throw error
  }
}

// Removing a listener cannot cancel notifications already queued for the old tab.
export function observeLocalChanges(onChange: (changes: Changes) => void) {
  let active = true
  const listener = (changes: Changes) => {
    if (active && chrome.runtime?.id) onChange(changes)
  }
  withLiveContext(() => chrome.storage.local.onChanged.addListener(listener))
  return () => {
    if (!active) return
    active = false
    withLiveContext(() => chrome.storage.local.onChanged.removeListener(listener))
  }
}
