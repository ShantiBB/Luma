import { setTimeout as delay } from 'node:timers/promises'

// Evaluate the resolved value of each async Chrome API call before polling again.
export async function waitForPopup(popup, condition, args) {
  const deadline = Date.now() + 6000
  do {
    if (await popup.evaluate(condition, args)) return
    await delay(50)
  } while (Date.now() < deadline)
  throw new Error('Timed out waiting for the extension popup to report the expected state')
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
