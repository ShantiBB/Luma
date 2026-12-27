import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const body =
  fixture +
  `
  <script>track.cues = [{ startTime: 0, endTime: 11, text: 'First running home to Hogwarts.' }]</script>`

// Use the worker's existing database without creating jobs, examples or UI notifications.
function wordMarks(seed = []) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('luma')
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const db = open.result
      const tx = db.transaction('wordMarks', seed.length ? 'readwrite' : 'readonly')
      const store = tx.objectStore('wordMarks')
      for (const mark of seed) store.add(mark)
      const rows = store.getAll()
      tx.oncomplete = () => resolve(rows.result)
      tx.onabort = () => reject(tx.error)
      db.close()
    }
  })
}

const profile = await mkdtemp(resolve('.output/saved-words-'))
let context
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-proxy-server',
      '--disable-background-networking',
    ],
  })
  context.setDefaultTimeout(6000)
  const errors = []
  context.on('weberror', (error) => errors.push(error.error().message))
  await context.route(/^https?:/, (route) =>
    route.request().url() === url
      ? route.fulfill({ contentType: 'text/html; charset=utf-8', body })
      : route.abort(),
  )
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate(() => {
    self.externalRequests = []
    const localFetch = self.fetch.bind(self)
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (request.url.startsWith(chrome.runtime.getURL(''))) return localFetch(request)
      self.externalRequests.push(new URL(request.url).origin)
      throw new Error('Unexpected external request')
    }
    const send = chrome.tabs.sendMessage.bind(chrome.tabs)
    chrome.tabs.sendMessage = async (tab, message, options) => {
      if (message.type === 'luma:local-translate') {
        return self.ready ? { text: 'пример' } : { error: 'chrome-unavailable' }
      }
      return send(tab, message, options)
    }
  })
  const page = await context.newPage()
  await page.goto(url)
  // Loading the initial phrase list ensures Dexie has created the current schema.
  await page.locator('luma-player [data-star]:enabled').waitFor({ state: 'attached' })
  const custom = 'У меня дома'
  const seed = [
    // This miss sorts first and must not prevent the rest of the batch from being translated.
    { word: 'aaaqzxqz', status: 'learn' },
    { word: 'first', status: 'known' },
    { word: 'hogwarts', status: 'learn' },
    { word: 'home', status: 'known', translation: custom },
    { word: 'run', status: 'learn' },
  ].map((mark) => ({ language: 'en', form: mark.word, updatedAt: 1234, examples: [], ...mark }))
  await worker.evaluate(wordMarks, seed)

  await page.reload()
  await page.locator('luma-player [data-panel-open]').click()
  const panel = page.locator('.luma-panel')
  await panel.locator('[data-tab="words"]').click()
  await panel
    .locator('[data-rank-from="unranked"] [data-rank-word="hogwarts"][data-status="learn"]')
    .waitFor()
  assert.equal(await panel.locator('[data-rank-word]').count(), 5)
  assert.equal(await panel.locator('[data-rank-word="aaaqzxqz"]').count(), 0)
  console.log('PASS  unranked words keep their status and words absent from this video stay out of ranks')
  await panel.locator('[data-word-view="library"]').click()
  const expected = { first: 'первый', hogwarts: 'Хогвартс', home: custom, run: 'бежать' }
  for (const { word, status } of seed) {
    if (!expected[word]) continue
    const row = panel.locator(`[data-saved-word="${word}"]`)
    await row.getByText(expected[word], { exact: true }).waitFor()
    assert.equal(await row.locator('[data-status]').getAttribute('data-status'), status)
  }
  console.log('PASS  old saved words get OpenRussian and FreeDict translations without opening a card')

  const stored = await worker.evaluate(wordMarks)
  assert.equal(stored.length, seed.length)
  for (const original of seed) {
    const mark = stored.find((item) => item.word === original.word)
    assert.equal(mark.status, original.status)
    assert.deepEqual(mark.examples, [])
    assert.equal(mark.translation, expected[original.word])
    if (original.translation) assert.deepEqual(mark, original)
  }
  assert.deepEqual(await worker.evaluate(() => self.externalRequests), [])
  assert.deepEqual(errors, [])
  console.log(
    'PASS  a missing word allows later results to persist while statuses and custom text stay intact',
  )
  await panel.locator('[data-all-words]').check()
  const missing = panel.locator('[data-saved-word="aaaqzxqz"]')
  const retry = panel.locator('[data-retry-words]')
  await retry.waitFor()
  assert.doesNotMatch(await missing.innerText(), /Waiting for translation/)
  await worker.evaluate(() => {
    self.ready = true
  })
  await retry.click()
  await missing.getByText('пример', { exact: true }).waitFor()
  await retry.waitFor({ state: 'detached' })
  assert.equal(
    (await worker.evaluate(wordMarks)).find((mark) => mark.word === 'aaaqzxqz').translation,
    'пример',
  )
  assert.deepEqual(errors, [])
  console.log('PASS  a retry fills the last gap when the translator becomes available')

  await panel.locator('[data-word-view="rank"]').click()
  const known = panel.locator('.panel-filters [data-status="known"]')
  const learn = panel.locator('.panel-filters [data-status="learn"]')
  await known.click()
  const word = panel.locator('[data-rank-word="first"]')
  await word.click()
  const card = page.locator('[data-dictionary]')
  await card.locator('[data-status="learn"]').click()
  await word.waitFor({ state: 'detached' })
  await card.waitFor({ state: 'detached' })
  assert.equal(await known.locator('b').innerText(), '1')
  assert.equal(await learn.locator('b').innerText(), '3')
  await learn.click()
  assert.equal(await word.getAttribute('data-status'), 'learn')
  console.log('PASS  marking a filtered word moves it to the new status and closes the detached card')

  await page.locator('luma-player [data-word]').filter({ hasText: 'running' }).first().click()
  await card.locator('[data-status="learn"][aria-pressed="true"]').click()
  const confirm = card.locator('[data-confirm-word]')
  assert.match(await confirm.innerText(), /\brun\b/)
  await confirm.locator('[data-cancel]').click()
  console.log('PASS  deleting an inflected word names the shared lemma in the confirmation')

  await page.evaluate(() => {
    track.language = 'ru'
    track.label = 'RUS'
    track.cues = [{ startTime: 0, endTime: 11, text: 'Привет, привет!' }]
    player.dispatchEvent(new Event('text-track-change'))
  })
  await panel
    .locator('[data-current-line] [data-panel-word]')
    .first()
    .filter({ hasText: 'Привет' })
    .waitFor()
  await panel.locator('[data-tab="words"]').click()
  assert.equal(await panel.locator('[data-word-view="rank"]').count(), 0)
  assert.equal(await panel.locator('[data-word-view="video"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await panel.locator('[data-rank-from]').count(), 0)
  const greeting = panel.locator('[data-count-min="2"] [data-group="привет"]')
  assert.equal(await greeting.getAttribute('data-count'), '2')
  assert.equal(await greeting.getAttribute('data-status'), 'new')
  assert.deepEqual(errors, [])
  console.log('PASS  Russian tracks use video counts without English ranks')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
