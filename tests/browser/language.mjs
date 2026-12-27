import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const body = fixture + '<script>addControls(player)</script>'
const profile = await mkdtemp(resolve('.output/language-'))
let context
try {
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    locale: 'en-US',
    args: [
      '--lang=en-US',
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
  const page = await context.newPage()
  await page.goto(url)
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)
  const language = popup.getByTestId('ui-language')
  const theme = popup.getByTestId('ui-theme')
  const panel = page.locator('.luma-panel')
  const saved = panel.locator('[data-tab="saved"]')
  const card = page.locator('[data-dictionary]')
  const current = page.locator('luma-player [data-current]')
  const site = page.locator('luma-site button')

  async function inspectWord() {
    await page.bringToFront()
    await page.evaluate(() => {
      video.currentTime = 1.5
    })
    await saved.click()
    await panel.locator('header button[aria-pressed]').click()
    await current.locator('[data-word]').filter({ hasText: 'First' }).click()
    await card.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  }
  async function checkLanguage(choice) {
    const ru = choice === 'ru'
    await popup
      .locator('h2')
      .filter({ hasText: ru ? 'Перевод' : 'Translation' })
      .waitFor()
    assert.equal(await language.inputValue(), choice)
    assert.equal(await popup.locator('html').getAttribute('lang'), ru ? 'ru' : 'en')
    assert.equal(
      await worker.evaluate(
        async () => (await chrome.storage.local.get({ uiLanguage: 'auto' })).uiLanguage,
      ),
      choice,
    )
    const provider = popup.getByTestId('word-translator').locator('option[value="inherit"]')
    assert.equal(await provider.textContent(), ru ? 'По умолчанию' : 'Default')
    await saved.filter({ hasText: ru ? 'Избранное' : 'Saved' }).waitFor()
    assert.equal(await saved.getAttribute('aria-selected'), 'true')
    const option = panel.locator('.panel-settings').getByTestId('pause').locator('option[value="now"]')
    assert.equal(await option.textContent(), ru ? 'При наведении' : 'On hover')
    await card
      .locator('[data-status="learn"]')
      .filter({ hasText: ru ? 'Изучаю' : 'Learning' })
      .waitFor()
    const replay = ru ? 'Повторить фразу' : 'Replay phrase'
    await page
      .locator(`[data-replay][aria-label="${replay}"][title="${replay} (S)"]`)
      .waitFor({ state: 'attached' })
    const next = ru ? 'Следующая фраза' : 'Next phrase'
    await page.locator(`luma-next button[aria-label="${next}"]`).waitFor({ state: 'attached' })
    assert.equal(await current.textContent(), 'First\nline.')
    const media = await page.evaluate(() => [
      video.paused,
      video.currentTime,
      player.textTracks.selected === track,
      track.language,
    ])
    assert.deepEqual(media, [true, 1.5, true, 'eng'])
  }

  await page.locator('[data-panel-open]').click()
  await inspectWord()
  await checkLanguage('auto')
  const captionColor = () => current.locator('[data-word]').first().evaluate((el) => getComputedStyle(el).color)
  const original = await captionColor()
  async function checkTheme(scheme) {
    for (const element of [popup.locator('html'), panel, card]) {
      await waitForPopup(element, (el, expected) => getComputedStyle(el).colorScheme === expected, scheme)
    }
    assert.equal(await captionColor(), original)
  }
  await checkTheme('dark')
  const dark = await card.evaluate((el) => getComputedStyle(el).backgroundColor)
  await theme.selectOption('light')
  await checkTheme('light')
  assert.notEqual(await card.evaluate((el) => getComputedStyle(el).backgroundColor), dark)
  await theme.selectOption('system')
  for (const colorScheme of ['dark', 'light']) {
    await popup.emulateMedia({ colorScheme })
    await page.emulateMedia({ colorScheme })
    await checkTheme(colorScheme)
  }
  console.log('PASS  popup, sidebar and open dictionary follow the theme while captions keep their colors')

  await language.selectOption('ru')
  await checkLanguage('ru')
  console.log(
    'PASS  switching to Russian updates the popup, controls, selected tab and open dictionary live',
  )

  await popup.reload()
  await page.reload()
  await inspectWord()
  await checkLanguage('ru')
  assert.equal(await theme.inputValue(), 'system')
  await checkTheme('light')
  await theme.selectOption('dark')
  await checkTheme('dark')
  await language.selectOption('en')
  await checkLanguage('en')
  console.log(
    'PASS  Russian survives reload and English restores the UI without changing the subtitle track',
  )

  await site.click()
  await panel.waitFor({ state: 'detached' })
  await language.selectOption('ru')
  await page.locator('luma-site button[aria-label="Включить Luma на kino.watch"]').waitFor()
  await language.selectOption('auto')
  await page.locator('luma-site button[aria-label="Enable Luma on kino.watch"]').waitFor()
  await site.click()
  await inspectWord()
  await checkLanguage('auto')
  assert.deepEqual(errors, [])
  console.log('PASS  the disabled site control follows language changes and Auto uses the browser language')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
