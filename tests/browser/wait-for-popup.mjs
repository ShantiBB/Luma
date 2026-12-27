import { setTimeout as delay } from 'node:timers/promises'

export async function poll(read, matches, description) {
  const deadline = Date.now() + 6000
  do {
    const value = await read()
    if (matches(value)) return value
    await delay(50)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for ' + description)
}

// Evaluate the resolved value of each async Chrome API call before polling again.
export function waitForPopup(popup, condition, args) {
  return poll(
    () => popup.evaluate(condition, args),
    Boolean,
    'the extension popup to report the expected state',
  )
}

export function waitForPhrase(popup, tab, startMs, translation) {
  return waitForPopup(
    popup,
    async ({ tab, startMs, translation }) => {
      const status = await chrome.tabs.sendMessage(tab, { type: 'luma:status' })
      return status?.phrases.some((p) => p.startMs === startMs && p.translation === translation)
    },
    { tab, startMs, translation },
  )
}
