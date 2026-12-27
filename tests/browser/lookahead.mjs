import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
// Each cue lasts 250 ms and is followed by 250 ms of silence.
const cues = Array.from({ length: 23 }, (_, i) => ({
  startTime: (i + 1) / 2,
  endTime: (i + 1) / 2 + 0.25,
  text: 'Sentence ' + i + '.',
}))
const body = fixture + '<script>track.cues = ' + JSON.stringify(cues) + '</script>'
const profile = await mkdtemp(resolve('.output/lookahead-'))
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
  await worker.evaluate(async () => {
    const localFetch = self.fetch.bind(self)
    self.lines = []
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (request.url.startsWith(chrome.runtime.getURL(''))) return localFetch(request)
      const url = new URL(request.url)
      if (url.origin + url.pathname !== 'https://api.mymemory.translated.net/get')
        throw new Error('Unmocked network request')
      const text = url.searchParams.get('q')
      self.lines.push(text)
      self.lastCall = performance.now()
      if (text === self.slowLine)
        await new Promise((resolve) => {
          self.finishLine = resolve
        })
      return Response.json({ responseStatus: 200, responseData: { translatedText: 'ru-' + text } })
    }
    await chrome.storage.local.set({ translator: 'mymemory', dualSubtitles: false, panelOpen: false })
  })

  const page = await context.newPage()
  await page.goto(url)
  const video = page.locator('#player video')
  const host = page.locator('luma-player')
  const current = host.locator('[data-current]')
  const translation = host.locator('[data-translation]')
  const dual = (dualSubtitles) =>
    worker.evaluate((value) => chrome.storage.local.set({ dualSubtitles: value }), dualSubtitles)
  async function seek(index, gap = false) {
    await video.evaluate(
      (v, position) => {
        v.pause()
        v.currentTime = position
      },
      cues[index].startTime + (gap ? 0.375 : 0.125),
    )
    if (gap) await current.waitFor({ state: 'detached' })
    else await current.filter({ hasText: cues[index].text }).waitFor()
  }
  const expected = []
  async function expectFetches(...indices) {
    expected.push(...indices.map((i) => cues[i].text))
    // Let the mock responses reach the content script before changing position.
    await waitForPopup(
      worker,
      (count) => self.lines.length >= count && performance.now() - self.lastCall >= 150,
      expected.length,
    )
    assert.deepEqual((await worker.evaluate(() => self.lines)).sort(), [...expected].sort())
  }
  await seek(2)
  assert.equal(await host.locator('.luma-panel').count(), 0)
  assert.deepEqual(await worker.evaluate(() => self.lines), [])
  await dual(true)
  await translation.filter({ hasText: 'ru-' + cues[2].text }).waitFor()
  await expectFetches(2, 3, 4, 5)
  assert.equal(await worker.evaluate(() => self.lines[0]), cues[2].text)
  console.log('PASS  enabling dual subtitles while paused requests the current line and exactly three more')

  // Observe the persistent host because the overlay is remounted for each new line.
  await host.evaluate((el) => {
    const root = el.shadowRoot
    window.sawLoading = false
    window.translationObserver = new MutationObserver(() => {
      if (root.querySelector('[data-translation] .luma-loading')) window.sawLoading = true
    })
    window.translationObserver.observe(root, { subtree: true, childList: true })
  })
  await seek(3)
  await translation.filter({ hasText: 'ru-' + cues[3].text }).waitFor()
  await expectFetches(6)
  const sawLoading = await page.evaluate(() => {
    window.translationObserver.disconnect()
    return window.sawLoading
  })
  assert.equal(sawLoading, false, 'A prepared line should never flash the translation loading state')
  console.log('PASS  a prepared translation appears immediately and only one new line is fetched')

  await seek(9, true)
  await translation.waitFor({ state: 'detached' })
  await expectFetches(10, 11, 12)
  await seek(18)
  await translation.filter({ hasText: 'ru-' + cues[18].text }).waitFor()
  await expectFetches(18, 19, 20, 21)
  console.log('PASS  seeking into a gap or a distant line moves the prefetch window')

  await dual(false)
  await translation.waitFor({ state: 'detached' })
  await seek(13)
  await page.waitForTimeout(600)
  await expectFetches()
  assert.equal(await translation.count(), 0)
  console.log('PASS  disabling dual subtitles stops lookahead requests')

  await worker.evaluate((text) => {
    self.slowLine = text
  }, cues[14].text)
  await dual(true)
  await translation.filter({ hasText: 'ru-' + cues[13].text }).waitFor()
  await expectFetches(13, 14)
  await dual(false)
  await translation.waitFor({ state: 'detached' })
  await worker.evaluate(() => self.finishLine())
  await page.waitForTimeout(500)
  await expectFetches()
  assert.deepEqual(errors, [])
  console.log('PASS  an in-flight reply cannot restart lookahead after dual subtitles are disabled')

  // Reload to discard the player's recent lines but preserve the worker's cache.
  await worker.evaluate(() => chrome.storage.local.set({ panelOpen: true }))
  await page.reload()
  await seek(2)
  const scroll = host.locator('.panel-scroll')
  await scroll.waitFor()
  await dual(true)
  await translation.filter({ hasText: 'ru-' + cues[2].text }).waitFor()
  await scroll.evaluate((el) => {
    el.scrollTop = el.scrollHeight
    window.keepScrolling = setInterval(() => el.dispatchEvent(new Event('scroll')), 100)
  })
  await scroll.getByText('ru-' + cues[21].text, { exact: true }).waitFor()
  await page.waitForTimeout(600)
  await expectFetches()
  await page.evaluate(() => clearInterval(window.keepScrolling))
  await scroll.getByText('ru-' + cues[22].text, { exact: true }).waitFor()
  assert.equal(await worker.evaluate((text) => self.lines.filter((s) => s === text).length, cues[22].text), 1)
  await dual(false)
  await worker.evaluate(() => chrome.storage.local.set({ panelOpen: false }))
  await scroll.waitFor({ state: 'detached' })
  console.log('PASS  cached panel rows appear while scrolling and new requests wait for scrolling to stop')

  await worker.evaluate(async () => {
    await chrome.storage.local.set({ infoNotifications: false, uiLanguage: 'en' })
    self.requests = []
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'luma:translate') self.requests.push(message.input.text)
    })
    self.fetch = async () => {
      throw new TypeError('offline')
    }
  })
  await seek(8)
  await dual(true)
  await translation.locator('.luma-failure').waitFor()
  const offline = host.locator('[data-notice="offline"][role="alert"]')
  await offline.filter({ hasText: 'No connection' }).waitFor()
  const requested = await worker.evaluate(() => self.requests)
  assert.deepEqual(requested, [cues[8].text])
  await worker.evaluate(() => chrome.storage.local.set({ uiLanguage: 'ru' }))
  await offline.filter({ hasText: 'Нет связи' }).waitFor()
  await host.locator('[data-replay][aria-label="Повторить фразу"]').waitFor({ state: 'attached' })
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  assert.deepEqual(await worker.evaluate(() => self.requests), requested)
  console.log('PASS  changing UI language does not retry failed subtitle translations')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
