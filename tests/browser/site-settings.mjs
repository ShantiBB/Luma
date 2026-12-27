import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const kinoUrl = 'https://kino.watch/item/view/test/s1e1'
const youtubeUrl = 'https://www.youtube.com/watch?v=M7lc1UVf-VE'
const kinoFixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const youtubeFixture = await readFile(new URL('../fixtures/youtube.html', import.meta.url), 'utf8')
const profile = await mkdtemp(resolve('.output/site-settings-'))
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
    const url = route.request().url()
    if (url === kinoUrl) {
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: kinoFixture + `<script>
          addControls(player)
          track.cues = [{ startTime: 0, endTime: 5, text: 'Cinema line.' }]
        </script>`,
      })
    }
    if (url === youtubeUrl) return route.fulfill({ contentType: 'text/html', body: youtubeFixture })
    if (url.startsWith('https://www.youtube.com/api/timedtext?')) {
      return route.fulfill({
        json: { events: [{ tStartMs: 0, dDurationMs: 5000, segs: [{ utf8: 'Video line.' }] }] },
      })
    }
    return route.abort()
  })
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate(async () => {
    const local = self.fetch.bind(self)
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (request.url.startsWith(chrome.runtime.getURL(''))) return local(request)
      if (request.url !== 'https://translation.googleapis.com/language/translate/v2')
        throw Error('Unexpected request')
      const { q } = await request.json()
      return Response.json({ data: { translations: [{ translatedText: 'ru-' + q }] } })
    }
    // Simulate a profile from before playback settings were split by site.
    await chrome.storage.local.set({ subtitleFont: 'Arial', pause: 'now', quickTranslate: false })
  })
  const options = await context.newPage()
  await options.goto(new URL('/options.html', worker.url()).href)
  const field = (id) => options.getByTestId(id)
  await field('nav-sites').click()
  await field('open-site-kino.watch').click()
  await field('player-site-youtube.com').click()
  await options.goBack()
  await field('site-kino.watch').waitFor()
  await field('site-youtube.com').waitFor()
  assert.equal(await field('nav-sites').getAttribute('aria-current'), 'page')
  await options.goForward()
  assert.equal(await field('player-site-youtube.com').getAttribute('aria-pressed'), 'true')
  await field('back-to-sites').click()
  await field('site-youtube.com').waitFor()
  await field('nav-general').click()
  console.log('PASS  browser history and the Playback return button lead back to both platform switches')
  await field('ui-theme').selectOption('light')
  await field('nav-translation').click()
  await field('translator').selectOption('google')
  await field('google-key').fill('offline-google')
  await field('save-google').click()
  await field('masked-google').waitFor()

  const kino = await context.newPage()
  const youtube = await context.newPage()
  const font = (page, family) =>
    waitForPopup(
      page.locator('luma-player [data-current] > span'),
      (el, expected) => getComputedStyle(el).fontFamily === expected,
      family,
    )
  const defaultFont = '"Luma Roboto", Arial, sans-serif'
  const panel = youtube.locator('.luma-panel')
  const next = youtube.locator('luma-next button')
  const kinoNext = kino.locator('luma-next button')
  const fontPicker = '[data-setting="subtitleFont"]'
  await kino.goto(kinoUrl)
  await youtube.goto(youtubeUrl)
  for (const page of [kino, youtube]) {
    await font(page, 'Arial, sans-serif')
    await page.locator('luma-next button').waitFor()
  }
  await youtube.locator('[data-panel-open]').click()
  await panel.locator('header button[aria-pressed]').click()
  assert.equal(await panel.getByTestId('pause').inputValue(), 'now')
  await panel.getByTestId('pause').press('Home')
  await panel.locator('[data-setting="showPhraseButtons"]').click()
  await next.waitFor({ state: 'hidden' })
  await panel.locator('[data-appearance] > summary').click()
  await panel.locator(fontPicker).press('g')
  await font(youtube, 'Georgia, serif')
  await font(kino, 'Arial, sans-serif')
  await kino.locator('[data-panel-open]').waitFor()
  await kinoNext.waitFor()
  console.log('PASS  both players inherit legacy settings and only YouTube follows its sidebar edits')

  await youtube.reload()
  await kino.reload()
  await font(youtube, 'Georgia, serif')
  await font(kino, 'Arial, sans-serif')
  await panel.waitFor()
  assert.equal(await next.count(), 0)
  await panel.locator('[data-panel-star]').click()
  await panel.locator('[data-tab="saved"]').click()
  await panel.getByText('ru-Video line.', { exact: true }).waitFor()
  const learned = kino.locator('[data-word][data-status="learn"]')
  await kino.getByText('Cinema', { exact: true }).click()
  await kino.locator('[data-dictionary] [data-status="learn"]').click()
  await learned.waitFor()
  await kino.keyboard.press('Escape')
  console.log('PASS  site-specific fonts, controls and sidebar survive reload in both players')

  await field('nav-player').click()
  await field('player-site-kino.watch').click()
  assert.equal(await field('pause').inputValue(), 'now')
  await field('dual').click()
  await kino.locator('[data-translation]').getByText('ru-Cinema line.', { exact: true }).waitFor()
  await options.locator('[data-appearance] > summary').click()
  await options.locator(fontPicker).press('v')
  await font(kino, 'Verdana, sans-serif')
  await font(youtube, 'Georgia, serif')
  assert.equal(await youtube.locator('[data-translation]').count(), 0)
  await options.locator('[data-shortcuts] > summary').click()
  await options.locator('[data-hotkey="nextHotkey"]').press('n')
  await waitForPopup(kinoNext, (button) => button.getAttribute('aria-keyshortcuts') === 'N')
  await field('player-site-youtube.com').click()
  assert.equal(await field('pause').inputValue(), 'off')
  assert.equal(await field('dual').isChecked(), false)
  assert.equal(await options.locator(fontPicker).inputValue(), 'Georgia')
  assert.equal(await options.locator('[data-hotkey="nextHotkey"]').inputValue(), 'D')
  await field('player-site-kino.watch').click()
  assert.ok(await field('dual').isChecked())
  assert.equal(await options.locator(fontPicker).inputValue(), 'Verdana')
  console.log('PASS  Playback switches sites and changes only the selected player live')

  await field('nav-sites').click()
  await field('reset-site-youtube.com').click()
  await field('cancel-reset-site').click()
  await field('confirm-reset-site').waitFor({ state: 'hidden' })
  await field('open-site-youtube.com').click()
  assert.equal(await field('player-site-youtube.com').getAttribute('aria-pressed'), 'true')
  assert.equal(await field('pause').inputValue(), 'off')
  await field('nav-sites').click()
  await field('site-kino.watch').click()
  await kino.locator('luma-player').waitFor({ state: 'detached' })
  await field('reset-site-kino.watch').click()
  await field('confirm-reset-site').click()
  await options.getByRole('status').filter({ hasText: 'kino.watch' }).waitFor()
  assert.equal(await field('site-kino.watch').isChecked(), false)
  await field('site-kino.watch').click()
  await font(kino, defaultFont)
  assert.equal(await kinoNext.getAttribute('aria-keyshortcuts'), 'D')
  assert.equal(await kino.locator('[data-translation]').count(), 0)
  await font(youtube, 'Georgia, serif')
  await panel.getByText('ru-Video line.', { exact: true }).waitFor()
  console.log('PASS  cancel keeps YouTube edits and resetting disabled kino.watch leaves it disabled')

  await field('reset-site-youtube.com').click()
  await field('confirm-reset-site').click()
  await font(youtube, defaultFont)
  await panel.waitFor({ state: 'detached' })
  await next.waitFor()
  assert.ok(await field('site-youtube.com').isChecked())
  await options.reload()
  await field('nav-general').click()
  assert.equal(await field('ui-theme').inputValue(), 'light')
  await field('nav-translation').click()
  await field('masked-google').waitFor()
  assert.equal(await field('translator').inputValue(), 'google')
  await field('nav-player').click()
  for (const site of ['kino.watch', 'youtube.com']) {
    await field('player-site-' + site).click()
    assert.equal(await field('pause').inputValue(), 'end')
    assert.ok(await field('quick').isChecked())
  }
  await kino.reload()
  await learned.waitFor()
  await youtube.reload()
  await font(youtube, defaultFont)
  await youtube.locator('[data-panel-open]').click()
  await panel.locator('[data-tab="saved"]').click()
  await panel.getByText('ru-Video line.', { exact: true }).waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS  reset restores playback defaults and preserves the theme, translator, key, word and phrase')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
