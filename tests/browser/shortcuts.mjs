import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const body =
  fixture + '<input id="search"><div contenteditable="true"></div><script>addControls(player)</script>'
const profile = await mkdtemp(resolve('.output/shortcuts-'))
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
  const page = await context.newPage()
  const panel = page.locator('.luma-panel')
  const settings = panel.locator('.panel-settings')
  const current = page.locator('luma-player [data-current]')
  const press = (key) => page.keyboard.press(key)
  async function openSettings() {
    await press('Alt+l')
    await panel.locator('header button[aria-pressed]').click()
    await settings.waitFor()
  }
  async function seek(seconds) {
    await page.evaluate((time) => {
      video.pause()
      video.currentTime = time
    }, seconds)
    await pausedAt(seconds)
  }
  async function pausedAt(seconds) {
    await page.waitForFunction(
      (time) => video.paused && !video.seeking && Math.abs(video.currentTime - time) < 0.001,
      seconds,
    )
  }
  await page.goto(url)
  await seek(1.5)
  await current.filter({ hasText: 'First' }).waitFor()
  await press('a')
  await pausedAt(1.5)
  await press('d')
  await pausedAt(4)
  await press('d')
  await pausedAt(4)
  await press('a')
  await pausedAt(1)
  await page.evaluate(() => video.play())
  await press('d')
  await page.waitForFunction(() => !video.paused && video.currentTime >= 4 && video.currentTime < 6)
  console.log('PASS  A and D step between cues without changing playback state or wrapping at the ends')

  await seek(3.5)
  await current.waitFor({ state: 'detached' })
  await press('s')
  await page.waitForFunction(() => !video.paused && video.currentTime >= 1 && video.currentTime < 2)
  await page.waitForFunction(() => video.paused && video.currentTime >= 2.999)
  assert.match(await current.textContent(), /First/)
  console.log('PASS  S in a gap replays the last cue and pauses at its end')

  await seek(4.5)
  const search = page.locator('#search')
  const editor = page.locator('[contenteditable]')
  await search.pressSequentially('asd')
  assert.equal(await search.inputValue(), 'asd')
  await editor.pressSequentially('asd')
  assert.equal(await editor.textContent(), 'asd')
  await editor.blur()
  await pausedAt(4.5)
  console.log('PASS  shortcuts leave text inputs and editable content alone')

  await openSettings()
  const quick = settings.getByTestId('quick')
  const delay = settings.getByTestId('hover-delay')
  const afterReplay = settings.getByTestId('after-replay')
  assert.ok(await quick.isChecked())
  assert.equal(await delay.inputValue(), '300')
  assert.ok(await afterReplay.isChecked())
  await delay.fill('650')
  await delay.blur()
  await waitForPopup(
    worker,
    async () => (await chrome.storage.local.get('hoverDelayMs')).hoverDelayMs === 650,
  )
  await quick.click()
  await waitForPopup(quick, (input) => !input.checked)
  await afterReplay.click()
  await waitForPopup(worker, async () => {
    const saved = await chrome.storage.local.get(['quickTranslate', 'pauseAfterReplay'])
    return saved.quickTranslate === false && saved.pauseAfterReplay === false
  })
  console.log('PASS  hover delay, quick translation and pause after replay save from the player settings')

  const shortcuts = settings.locator('details[data-shortcuts] > summary')
  await shortcuts.click()
  const field = (name) => settings.locator(`input[data-hotkey="${name}"]`)
  const previous = field('previousHotkey')
  // S is already in use. Recording must neither trigger replay nor replace A.
  await previous.press('s')
  await panel.getByRole('alert').waitFor()
  await previous.press('Escape')
  assert.equal(await previous.inputValue(), 'A')
  await pausedAt(4.5)
  for (const [name, key, binding] of [
    ['previousHotkey', 'j', 'J'],
    ['repeatHotkey', 'k', 'K'],
    ['nextHotkey', 'Alt+j', 'Alt+J'],
  ]) {
    await field(name).press(key)
    await waitForPopup(
      worker,
      async ([name, binding]) => (await chrome.storage.local.get(name))[name] === binding,
      [name, binding],
    )
  }
  await press('Alt+l')
  await panel.waitFor({ state: 'hidden' })
  await press('a')
  await pausedAt(4.5)
  await press('j')
  await pausedAt(1)
  console.log('PASS  recording rejects collisions and new bindings apply immediately with the panel closed')

  await page.reload()
  await seek(1.5)
  await current.filter({ hasText: 'First' }).waitFor()
  await press('d')
  await pausedAt(1.5)
  await press('Alt+j')
  await pausedAt(4)
  await seek(5.5)
  await press('k')
  await page.waitForFunction(() => !video.paused && video.currentTime >= 4 && video.currentTime < 5)
  await page.waitForFunction(() => !video.paused && video.currentTime > 6.1)
  console.log('PASS  custom keys survive reload and repeat follows the overlay pause setting')

  await seek(1.5)
  await openSettings()
  assert.equal(await afterReplay.isChecked(), false)
  assert.equal(await quick.isChecked(), false)
  await quick.click()
  await waitForPopup(quick, (input) => input.checked)
  assert.equal(await delay.inputValue(), '650')
  await shortcuts.click()
  const next = field('nextHotkey')
  assert.equal(await next.inputValue(), 'Alt+J')
  await next.press('Delete')
  const nextButton = page.locator('luma-next button')
  await waitForPopup(nextButton, (button) => !button.hasAttribute('aria-keyshortcuts'))
  await press('Alt+j')
  await pausedAt(1.5)
  await settings.locator('[data-reset-shortcuts]').click()
  await waitForPopup(nextButton, (button) => button.getAttribute('aria-keyshortcuts') === 'D')
  const cdp = await context.newCDPSession(page)
  for (const type of ['keyDown', 'keyUp']) {
    await cdp.send('Input.dispatchKeyEvent', { type, key: 'в', code: 'KeyD', windowsVirtualKeyCode: 68 })
  }
  await pausedAt(4)
  console.log('PASS  disabling and resetting keys in the sidebar updates the player and works in Russian')

  const visibility = settings.locator('[data-setting="showPhraseButtons"]')
  assert.ok(await visibility.isChecked())
  await visibility.click()
  await nextButton.waitFor({ state: 'detached' })
  await panel.locator('[data-panel-close]').click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('luma-previous, luma-next').count(), 0)
  assert.equal(await page.locator('.desktop-seek-btn').count(), 2)
  assert.ok(await page.locator('luma-site button').isVisible())
  await press('a')
  await pausedAt(1)
  await press('d')
  await pausedAt(4)
  await page.reload()
  await seek(1.5)
  await current.waitFor()
  assert.equal(await page.locator('luma-previous, luma-next').count(), 0)
  await openSettings()
  assert.equal(await visibility.isChecked(), false)
  await visibility.click()
  await nextButton.waitFor()
  await page.locator('luma-previous button').waitFor()
  await waitForPopup(visibility, (el) => el.checked)
  assert.deepEqual(errors, [])
  console.log('PASS  arrow visibility persists across reload and hidden arrows leave shortcuts usable')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
