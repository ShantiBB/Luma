export const defaults = {
  enabled: true,
  'kino.watch': true,
  pause: 'end' as 'now' | 'off' | 'end',
  pauseAfterReplay: true,
  resumeMs: 300,
  translator: 'deepl' as 'deepl' | 'google',
  autoFallback: false,
  dualSubtitles: false,
  quickTranslate: true,
  hoverDelayMs: 300,
  translationRevision: '',
}
export type Settings = typeof defaults
export function observeSettings(onChange: (settings: Settings) => void) {
  let version = 0
  const read = async () => {
    const request = ++version
    const values = await chrome.storage.local.get(defaults)
    if (version === request) onChange(values as Settings)
  }
  const changed = (keys: Record<string, chrome.storage.StorageChange>) => {
    if (Object.keys(keys).some((k) => Object.hasOwn(defaults, k))) void read()
  }
  chrome.storage.local.onChanged.addListener(changed)
  void read()
  return () => {
    ++version
    chrome.storage.local.onChanged.removeListener(changed)
  }
}
