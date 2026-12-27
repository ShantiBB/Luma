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
  fixture +
  `
  <style>#player, media-provider, #player video { width: 1280px; height: 720px }</style>
  <script>track.cues = [{ startTime: 0, endTime: 11, text: 'Ready to go?' }]</script>`
const profile = await mkdtemp(resolve('.output/appearance-'))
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
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (request.url.startsWith(chrome.runtime.getURL(''))) return localFetch(request)
      if (!request.url.startsWith('https://api.mymemory.translated.net/get?')) throw Error('Unexpected URL')
      return Response.json({ responseStatus: 200, responseData: { translatedText: 'Готов идти?' } })
    }
    await chrome.storage.local.set({ translator: 'mymemory', dualSubtitles: true, quickTranslate: false })
  })
  const page = await context.newPage()
  const row = page.locator('.luma-row')
  const panel = page.locator('.luma-panel')
  const setting = (key) => panel.locator(`input[data-setting="${key}"]`)
  const lock = setting('subtitleLocked')
  const bottom = setting('subtitleBottom')
  const move = row.locator('[data-subtitle-move]')
  const handles = row.locator('.luma-handles')
  const corner = handles.locator('[data-subtitle-resize="top-right"]')
  async function checkText(size, translation, opacity) {
    await row.locator('[data-translation] > span').waitFor()
    await page.waitForFunction(
      ({ row, size, translation, opacity }) => {
        const media = document.querySelector('#player video').getBoundingClientRect()
        function matches(selector, expected) {
          const span = row.querySelector(selector)
          const rect = span.getBoundingClientRect()
          const style = getComputedStyle(span)
          const alpha = parseFloat(style.backgroundColor.match(/[\d.]+(?=\))/)?.[0])
          return (
            Math.abs(parseFloat(style.fontSize) - expected) < 0.1 &&
            Math.abs(alpha - opacity) < 0.005 &&
            Math.abs(rect.left + rect.width / 2 - media.left - media.width / 2) < 1
          )
        }
        return matches('[data-current] > span', size) && matches('[data-translation] > span', translation)
      },
      { row: await row.elementHandle(), size, translation, opacity },
    )
  }
  async function drag(handle, dx, dy) {
    await row.hover()
    await handle.hover()
    const { x, y, width, height } = await handle.boundingBox()
    await page.mouse.down()
    await page.mouse.move(x + width / 2 + dx, y + height / 2 + dy, { steps: 6 })
    await page.mouse.up()
  }

  await page.goto(url)
  await row.getByText('Готов идти?', { exact: true }).waitFor()
  await checkText(32, 24, 0.5)
  await page.locator('#player, media-provider, #player video').evaluateAll((elements) => {
    for (const element of elements) element.style.height = '540px'
  })
  await checkText(24, 18, 0.5)
  console.log('PASS  both subtitle lines scale with the media and have matching half-opacity backgrounds')

  await page.keyboard.press('Alt+l')
  await panel.locator('header button[aria-pressed]').click()
  await panel.locator('details[data-appearance] > summary').click()
  assert.ok(await setting('subtitleAutoScale').isChecked())
  assert.ok(await lock.isChecked())
  assert.ok(await bottom.isEnabled())
  assert.equal(await bottom.inputValue(), '10')
  await setting('subtitleAutoScale').click()
  assert.equal(await setting('subtitleSize').inputValue(), '32')
  assert.equal(await setting('translationSize').inputValue(), '24')
  const opacity = setting('subtitleOpacity')
  // Use real range key events, allowing storage to update the controlled value between presses.
  for (const value of [40, 30, 29, 28, 27, 26, 25]) {
    await opacity.press(value >= 30 ? 'PageDown' : 'ArrowLeft')
    await waitForPopup(opacity, (input, target) => input.valueAsNumber === target, value)
  }
  await checkText(32, 24, 0.25)
  await setting('translationSize').fill('22')
  await checkText(32, 22, 0.25)
  console.log('PASS  fixed font sizes, live background adjustment and centering beside the panel')

  const initial = await row.boundingBox()
  await bottom.press('ArrowUp')
  await waitForPopup(bottom, (input) => input.valueAsNumber === 11)
  const { subtitleBottom } = await worker.evaluate(() => chrome.storage.local.get('subtitleBottom'))
  assert.equal(subtitleBottom, 11)
  assert.ok(await lock.isChecked())
  await row.hover()
  assert.equal(await handles.count(), 0)
  const height = (await page.locator('#player video').boundingBox()).height
  assert.ok(Math.abs(initial.y - (await row.boundingBox()).y - height / 100) < 1)
  console.log('PASS  the bottom offset updates and persists while on-video dragging stays locked')

  await lock.click()
  await waitForPopup(lock, (input) => !input.checked)
  await row.hover()
  await corner.waitFor()
  assert.equal(await row.locator('[data-subtitle-resize]').count(), 1)
  assert.equal(await corner.evaluate((el) => getComputedStyle(el).cursor), 'nesw-resize')
  const frame = await handles.boundingBox()
  const grip = await corner.boundingBox()
  const bar = await move.boundingBox()
  assert.ok(Math.abs(grip.x + grip.width / 2 - frame.x - frame.width) < 12)
  assert.ok(Math.abs(grip.y + grip.height / 2 - frame.y) < 12)
  assert.ok(Math.abs(bar.x + bar.width / 2 - frame.x - frame.width / 2) < 2)
  assert.ok(Math.abs(bar.y + bar.height / 2 - frame.y) < 12)
  const before = await row.boundingBox()
  await drag(move, 50, -70)
  await waitForPopup(
    worker,
    async () => (await chrome.storage.local.get('subtitleBottom')).subtitleBottom > 11,
  )
  const after = await row.boundingBox()
  assert.ok(Math.abs(before.y - after.y - 70) < 6)
  await checkText(32, 22, 0.25)
  await drag(corner, 44, -44)
  await waitForPopup(worker, async () => (await chrome.storage.local.get('subtitleSize')).subtitleSize > 32)
  const saved = await worker.evaluate(() =>
    chrome.storage.local.get(['subtitleSize', 'translationSize', 'subtitleBottom']),
  )
  assert.ok(saved.translationSize > 22)
  await checkText(saved.subtitleSize, saved.translationSize, 0.25)
  await lock.click()
  await waitForPopup(lock, (input) => input.checked)
  assert.ok(await bottom.isEnabled())
  await row.hover()
  await move.waitFor({ state: 'hidden' })
  await corner.waitFor({ state: 'hidden' })
  console.log(
    'PASS  top bar moves vertically, one top-right grip enlarges both lines and locking hides both',
  )

  await page.reload()
  await panel.waitFor()
  await checkText(saved.subtitleSize, saved.translationSize, 0.25)
  const media = await page.locator('#player video').boundingBox()
  const restored = await row.boundingBox()
  const offset = media.y + media.height - restored.y - restored.height
  assert.ok(Math.abs(offset - (media.height * saved.subtitleBottom) / 100) < 2)
  console.log('PASS  sizes, opacity and percentage position survive reload at a different media height')

  await panel.locator('header button[aria-pressed]').click()
  await panel.locator('details[data-appearance] > summary').click()
  await panel.locator('[data-reset-appearance]').click()
  await checkText(32, 24, 0.5)
  await page.evaluate(() => {
    video.currentTime = 11.5
  })
  await row.locator('[data-preview] [data-translation]').waitFor()
  await lock.click()
  await waitForPopup(lock, (input) => !input.checked)
  await drag(corner, -44, 44)
  await waitForPopup(worker, async () => (await chrome.storage.local.get('subtitleSize')).subtitleSize < 32)
  const smaller = await worker.evaluate(() => chrome.storage.local.get(['subtitleSize', 'translationSize']))
  assert.ok(smaller.translationSize < 24)
  await checkText(smaller.subtitleSize, smaller.translationSize, 0.5)
  await bottom.press('End')
  await waitForPopup(bottom, (input) => input.valueAsNumber === 90)
  assert.ok((await row.boundingBox()).y >= media.y)
  await panel.locator('details[data-appearance] > summary').click()
  await row.waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  console.log('PASS  down-left drag shrinks both preview lines and keeps them centered during silence')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
