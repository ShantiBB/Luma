import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { playerStorage } from './player-storage.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/youtube.html', import.meta.url), 'utf8')
const origin = 'https://www.youtube.com'
const first = 'M7lc1UVf-VE'
const second = 'aqz-KE-bpKQ'
const overlapping = 'overlap_001'
const profile = await mkdtemp(resolve('.output/yt-'))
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
  await context.route(/^https?:/, (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== origin) return route.abort()
    if (url.pathname === '/watch') return route.fulfill({ contentType: 'text/html', body: fixture })
    if (url.pathname !== '/api/timedtext') return route.abort()
    const video = url.searchParams.get('v')
    if (video === overlapping) {
      return route.fulfill({
        json: {
          events: [
            { tStartMs: 1000, dDurationMs: 2000, segs: [{ utf8: 'First line.' }] },
            { tStartMs: 1250, dDurationMs: 2000, segs: [{ utf8: 'Second line.' }] },
          ],
        },
      })
    }
    if (url.searchParams.get('lang') === 'de') return route.fulfill({ status: 200, body: '' })
    if (url.searchParams.get('lang') === 'fr') {
      return route.fulfill({
        json: { events: [{ tStartMs: 200, dDurationMs: 3200, segs: [{ utf8: 'Bonjour.' }] }] },
      })
    }
    if (url.searchParams.get('lang') === 'ru') {
      return route.fulfill({
        json: { events: [{ tStartMs: 500, dDurationMs: 3000, segs: [{ utf8: 'Другая дорожка.' }] }] },
      })
    }
    return route.fulfill({
      json: {
        events: [
          {
            tStartMs: 1000,
            dDurationMs: 2000,
            segs: [{ utf8: video === first ? 'First' : 'Another' }, { utf8: ' line.' }],
          },
          { tStartMs: 4000, dDurationMs: 2000, segs: [{ utf8: 'Second line.' }] },
        ],
      },
    })
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const playback = playerStorage(worker, 'youtube.com')
  await worker.evaluate(() => chrome.storage.local.set({ 'kino.watch': false }))
  const page = await context.newPage()
  await page.goto(origin + '/watch?v=' + first)
  const site = page.locator('luma-site button')
  const next = page.locator('luma-next button')
  const previous = page.locator('luma-previous button')
  const cue = page.locator('luma-player [data-current]')
  const replay = page.locator('luma-player [data-replay]')
  const star = page.locator('luma-player [data-star]')
  const cc = page.locator('.ytp-subtitles-button')
  const native = page.locator('.ytp-caption-segment')
  const pausedAt = (seconds) =>
    page.waitForFunction(
      (time) => video.paused && !video.seeking && Math.abs(video.currentTime - time) < 0.001,
      seconds,
    )
  await page.waitForFunction(() => video.readyState > 0 && player.dataset.loaded === 'First')
  await page.evaluate(() => {
    video.currentTime = 1.5
  })
  await cue.filter({ hasText: 'First line.' }).waitFor()
  await native.waitFor({ state: 'hidden' })
  for (const seconds of [3, 3.05, 3.95]) {
    await page.evaluate((time) => {
      video.currentTime = time
    }, seconds)
    await pausedAt(seconds)
    const flashed = await native.evaluate(async (layer, time) => {
      layer.textContent = time < 3.5 ? 'First line.' : 'Second line.'
      for (let frame = 0; frame < 2; frame++) {
        await new Promise(requestAnimationFrame)
        if (layer.checkVisibility({ visibilityProperty: true })) return true
      }
      return false
    }, seconds)
    assert.equal(flashed, false, 'native captions flashed at ' + seconds)
    assert.equal(await cue.count(), 0, 'unexpected Luma caption at ' + seconds)
  }
  await page.evaluate(() => {
    video.currentTime = 1.5
  })
  await cue.filter({ hasText: 'First line.' }).waitFor()
  console.log('PASS  YouTube caption repaints stay hidden near both edges of a gap')
  assert.equal(await replay.evaluate((button) => getComputedStyle(button).opacity), '0')
  assert.equal(await site.getAttribute('aria-pressed'), 'true')
  await next.waitFor()
  await previous.waitFor()
  const toggle = await site.boundingBox()
  const autoplay = await page
    .locator('.ytp-right-controls-left > luma-site + .ytp-autonav-toggle')
    .boundingBox()
  assert.ok(toggle.x + toggle.width <= autoplay.x + 1)
  assert.ok(Math.abs(toggle.y + toggle.height / 2 - autoplay.y - autoplay.height / 2) < 1)
  const playerBox = await page.locator('#ytd-player').boundingBox()
  const upper = await next.boundingBox()
  const lower = await previous.boundingBox()
  const seekBar = page.locator('.ytp-progress-bar-container')
  const progress = await seekBar.boundingBox()
  assert.ok(upper.x >= playerBox.x && upper.x < playerBox.x + 64)
  assert.equal(upper.x, lower.x)
  assert.ok(upper.y + upper.height <= lower.y && lower.y + lower.height <= progress.y)
  await page.evaluate(() => player.classList.add('ytp-autohide'))
  await next.waitFor({ state: 'hidden' })
  await previous.waitFor({ state: 'hidden' })
  await page.evaluate(() => player.classList.remove('ytp-autohide'))
  await next.waitFor()
  assert.ok(await previous.isDisabled())
  await next.click()
  await pausedAt(4)
  await cue.filter({ hasText: 'Second line.' }).waitFor()
  assert.ok(await next.isDisabled())
  await previous.click()
  await pausedAt(1)
  console.log('PASS  YouTube XHR captions, toggle before autoplay, two left arrows and paused seeking')

  const panel = page.locator('.luma-panel')
  const media = page.locator('video')
  // YouTube moves an existing player into a new container during page load.
  await page.evaluate(() => {
    const root = document.createElement('div')
    root.id = 'container'
    root.style.height = '100%'
    player.before(root)
    root.append(player)
    document.dispatchEvent(new Event('yt-page-data-updated'))
  })
  await page.locator('#container > luma-player [data-current]').waitFor()
  async function checkLayout(sidebar) {
    const right = sidebar?.x ?? playerBox.x + playerBox.width
    const center = (playerBox.x + right) / 2
    await page.waitForFunction(
      (width) => document.querySelector('.ytp-chrome-bottom').clientWidth === width,
      progress.width - (sidebar?.width ?? 0),
    )
    const bar = await seekBar.boundingBox()
    assert.ok(bar.x + bar.width <= right, 'YouTube seek bar extends under the sidebar')
    assert.ok(Math.abs(bar.x + bar.width / 2 - center) < 1, 'Seek bar is centered under the video')
    for (const element of [media, cue, site, page.locator('.ytp-settings-button')]) {
      const box = await element.boundingBox()
      assert.ok(box.width > 0 && box.x >= playerBox.x && box.x + box.width <= right + 1, String(element))
      if (element === cue || element === media)
        assert.ok(Math.abs(box.x + box.width / 2 - center) < 1, String(element))
    }
    if (sidebar) {
      assert.equal(sidebar.y, playerBox.y)
      assert.equal(sidebar.height, playerBox.height)
      assert.equal(sidebar.x + sidebar.width, playerBox.x + playerBox.width)
    } else {
      assert.equal(bar.width, progress.width)
      assert.equal((await site.boundingBox()).x, toggle.x)
    }
  }
  await page.locator('luma-player [data-panel-open]').click()
  const sidebar = await panel.boundingBox()
  await checkLayout(sidebar)
  await panel.getByRole('separator').press('ArrowLeft')
  await page.waitForFunction(
    ({ node, width }) => node.getBoundingClientRect().width > width,
    { node: await panel.elementHandle(), width: sidebar.width },
  )
  await checkLayout(await panel.boundingBox())
  await panel.locator('header button[aria-pressed]').click()
  await panel.locator('[data-setting="showPhraseButtons"]').click()
  await next.waitFor({ state: 'hidden' })
  await previous.waitFor({ state: 'hidden' })
  await panel.locator('[data-panel-close]').click()
  await panel.waitFor({ state: 'detached' })
  await checkLayout(null)
  console.log('PASS  video, captions and YouTube controls follow the full-height sidebar and restore on close')
  await page.evaluate(() => {
    video.currentTime = 2.5
  })
  await pausedAt(2.5)
  await cue.hover()
  await page.waitForFunction(
    (button) => getComputedStyle(button).opacity === '1',
    await replay.elementHandle(),
  )
  const play = await replay.boundingBox()
  assert.ok(play.x + play.width <= (await cue.boundingBox()).x)
  await replay.click()
  await page.waitForFunction(() => !video.paused && video.currentTime > 1 && video.currentTime < 2)
  await page.evaluate(() => video.pause())
  console.log('PASS  hovering a YouTube subtitle reveals replay on the left even with both arrows hidden')

  await page.keyboard.press('d')
  await pausedAt(4)
  await page.keyboard.press('a')
  await pausedAt(1)
  await playback.set({ showPhraseButtons: true })
  await next.waitFor()
  await previous.waitFor()
  console.log('PASS  hiding YouTube arrows leaves the sidebar, toolbar and shortcuts usable')

  await cc.click()
  await cue.waitFor({ state: 'detached' })
  await next.waitFor({ state: 'hidden' })
  await previous.waitFor({ state: 'hidden' })
  await site.waitFor()
  await cc.click()
  await cue.filter({ hasText: 'First line.' }).waitFor()
  await cue.hover()
  await star.click()
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  await site.click()
  await page.locator('luma-player').waitFor({ state: 'detached' })
  await native.waitFor()
  await page.locator('luma-site button[aria-pressed=false]').waitFor()
  await site.click()
  await cue.filter({ hasText: 'First line.' }).waitFor()
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  assert.deepEqual(await worker.evaluate(() => chrome.storage.local.get(['kino.watch', 'youtube.com'])), {
    'kino.watch': false,
    'youtube.com': true,
  })
  console.log('PASS  CC and site toggles restore YouTube captions independently of kino.watch')

  const switchLanguage = (lang) =>
    page.evaluate(async (language) => {
      track.languageCode = language
      const request = new URL(url(), location.origin)
      request.searchParams.set('lang', language)
      await fetch(request).then((response) => response.text())
    }, lang)
  for (const key of ['enabled', 'youtube.com']) {
    await worker.evaluate((key) => chrome.storage.local.set({ [key]: false }), key)
    await page.locator('luma-player').waitFor({ state: 'detached' })
    if (key === 'enabled') await switchLanguage('ru')
    else {
      await page.evaluate(async () => {
        track.languageCode = 'ru'
        const request = new XMLHttpRequest()
        request.open('GET', url().replace('lang=en', 'lang=ru'))
        await new Promise((resolve) => {
          request.onload = resolve
          request.send()
        })
      })
    }
    await worker.evaluate((key) => chrome.storage.local.set({ [key]: true }), key)
    await page.locator('luma-player').waitFor({ state: 'attached' })
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    )
    assert.equal(await cue.count(), 0, 'a track requested while ' + key + ' was off must stay native')
    await native.waitFor()
    await page.evaluate(() => {
      track.languageCode = 'en'
    })
    await cue.filter({ hasText: 'First line.' }).waitFor()
  }
  console.log('PASS  disabled Luma ignores new fetch and XHR tracks, keeps previously active CC on restart')
  await switchLanguage('de')
  await cue.waitFor({ state: 'detached' })
  await native.waitFor()
  await next.waitFor({ state: 'hidden' })
  await switchLanguage('ru')
  await cue.filter({ hasText: 'Другая дорожка.' }).waitFor()
  await worker.evaluate(() => {
    self.marked = []
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'marks:set') self.marked.push(message)
    })
  })
  await page.locator('luma-player [data-panel-open]').click()
  await panel.locator('[data-tab="saved"]').click()
  const savedWord = panel.locator('[data-panel-word]').filter({ hasText: 'First' })
  await savedWord.click()
  const card = page.locator('luma-player [data-dictionary]')
  await card.locator('[data-status="learn"]').click()
  await card.locator('[data-status="learn"][aria-pressed=true]').waitFor()
  assert.equal(await worker.evaluate(() => self.marked.at(-1).language), 'en')
  assert.equal(await savedWord.getAttribute('data-status'), 'learn')
  await page.keyboard.press('Escape')
  await panel.locator('[data-panel-close]').click()
  console.log('PASS  words from English favorites keep their language on a Russian track')
  await switchLanguage('fr')
  await cue.filter({ hasText: 'Bonjour.' }).waitFor()
  await cue.hover()
  await star.click()
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  await page.locator('luma-player [data-panel-open]').click()
  await panel.locator('[data-tab="saved"]').click()
  const french = panel.locator('.panel-line').filter({ hasText: 'Bonjour.' })
  await french.getByText('Translation unavailable').waitFor()
  assert.equal(await french.locator('[data-retry-phrase]').count(), 0)
  await panel.locator('[data-panel-close]').click()
  console.log('PASS  unsupported tracks keep the saved phrase without a permanent translation spinner')
  await page.evaluate(() => {
    track.languageCode = 'en'
  })
  await cue.filter({ hasText: 'First line.' }).waitFor()
  await page.evaluate(() => player.classList.add('ad-showing'))
  await page.locator('luma-player, luma-site').first().waitFor({ state: 'detached' })
  await native.waitFor()
  await page.evaluate(() => player.classList.remove('ad-showing'))
  await cue.filter({ hasText: 'First line.' }).waitFor()
  console.log('PASS  changes track, keeps native captions on empty response and suspends during ads')

  await page.locator('#ytd-player').evaluate((node) => {
    node.style.height = '390px'
    node.style.width = '690px'
    window.dispatchEvent(new Event('resize'))
  })
  await page.waitForFunction(() => {
    const box = document
      .querySelector('luma-player')
      .shadowRoot.querySelector('[data-current]')
      .getBoundingClientRect()
    return box.bottom < document.querySelector('.ytp-progress-bar-container').getBoundingClientRect().top
  })
  console.log('PASS  captions clear the seek bar in a short player')

  // YouTube replaces the video without reloading the document or necessarily replacing the player.
  const navigate = (path) =>
    page.evaluate((path) => {
      history.pushState({}, '', path)
      document.dispatchEvent(new Event('yt-navigate-finish'))
    }, path)
  await navigate('/watch?v=' + second + '&list=test')
  await cue.filter({ hasText: 'Another line.' }).waitFor()
  await page.locator('luma-player [data-star][aria-pressed=false]:enabled').waitFor()
  assert.equal(await page.locator('luma-player').count(), 1)
  assert.equal(await page.locator('luma-site, luma-next, luma-previous').count(), 3)
  await page.locator('.ytp-autonav-toggle').evaluate((button) => button.remove())
  await page.locator('luma-site + .ytp-subtitles-button').waitFor()
  await navigate('/results?search_query=test')
  await page
    .locator('luma-player, luma-site, luma-previous, luma-next')
    .first()
    .waitFor({ state: 'detached' })
  await native.waitFor()
  console.log('PASS  SPA navigation switches fetch captions and favorites, leaving watch cleans up')

  await worker.evaluate(() => chrome.storage.local.set({ enabled: false }))
  await page.goto(origin + '/watch?v=' + first)
  await page.waitForFunction(() => video.readyState > 0 && player.dataset.loaded === 'First')
  await page.evaluate(() => {
    video.currentTime = 1.5
  })
  await pausedAt(1.5)
  await worker.evaluate(() => chrome.storage.local.set({ enabled: true }))
  await page.locator('luma-player').waitFor({ state: 'attached' })
  await native.waitFor()
  assert.equal(await cue.count(), 0)
  await cc.click()
  await cc.click()
  await cue.filter({ hasText: 'First line.' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS  initially disabled page ignores early CC and captures the next response on activation')

  await worker.evaluate(() => {
    self.lines = []
    chrome.runtime.onMessage.addListener((message) => {
      if (message.type === 'luma:translate' && message.input.kind === 'line')
        self.lines.push(message.input.text)
    })
  })
  await playback.set({ quickTranslate: false })
  await navigate('/watch?v=' + overlapping)
  await cue.filter({ hasText: 'Second line.' }).waitFor()
  await cue.locator('[data-word]').filter({ hasText: 'Second' }).click()
  assert.equal(await card.locator('.luma-context').innerText(), 'Second line.')
  await card.locator('[data-status="learn"]').click()
  await card.locator('[data-status="learn"][aria-pressed=true]').waitFor()
  assert.deepEqual(await worker.evaluate(() => self.marked.at(-1).example.cue), {
    startMs: 1250,
    endMs: 3250,
    text: 'Second line.',
  })
  await page.keyboard.press('Escape')
  const secondRow = page.locator('.luma-row').filter({ hasText: 'Second line.' })
  await secondRow.hover()
  await secondRow.locator('[data-translate]').click()
  await secondRow.locator('[data-translation]').waitFor()
  assert.deepEqual(await worker.evaluate(() => self.lines), ['Second line.'])
  await secondRow.hover()
  await secondRow.locator('[data-translate]').click()
  await secondRow.locator('[data-translation]').waitFor({ state: 'detached' })
  // The shorter row moves down after hiding the translation. Reveal its controls again.
  await secondRow.hover()
  await secondRow.locator('[data-star]').click()
  await secondRow.locator('[data-star][aria-pressed=true]').waitFor()
  await page.locator('luma-player [data-panel-open]').click()
  await panel.locator('[data-tab="saved"]').click()
  await panel.locator('.panel-line').filter({ hasText: 'Second line.' }).waitFor()
  assert.equal(await panel.locator('.panel-line').count(), 1)
  await panel.locator('[data-panel-close]').click()
  await secondRow.hover()
  await secondRow.locator('[data-replay]').click()
  await page.waitForFunction(() => !video.paused && video.currentTime >= 1.25 && video.currentTime < 2)
  await page.waitForFunction(() => video.paused && video.currentTime >= 3.249)
  assert.equal(await cue.textContent(), 'Second line.')
  assert.deepEqual(errors, [])
  console.log('PASS  concurrent speakers keep separate word examples, translations, favorites and replay')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
