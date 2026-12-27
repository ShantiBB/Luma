import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const originalSize = 25
const translationSize = 20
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
  const setting = (key) => panel.locator(`[data-setting="${key}"]`)
  const reset = (key) => panel.locator(`[data-reset-setting="${key}"]`)
  const original = row.locator('[data-current] > span')
  const translated = row.locator('[data-translation] > span')
  const style = (locator, prop, value) =>
    waitForPopup(locator, (el, [key, expected]) => getComputedStyle(el)[key] === expected, [prop, value])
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
  await checkText(originalSize, translationSize, 0.5)
  await style(original, 'borderRadius', '4px')
  await style(original, 'paddingLeft', '13px')
  for (const height of [1080, 240, 540]) {
    await page.locator('#player, media-provider, #player video').evaluateAll((elements, value) => {
      for (const element of elements) {
        element.style.height = value + 'px'
        element.style.width = Math.max(1280, value * 16 / 9) + 'px'
      }
    }, height)
    await checkText((originalSize * height) / 720, (translationSize * height) / 720, 0.5)
  }
  await style(original, 'borderRadius', '3px')
  await style(original, 'paddingLeft', '9.75px')
  await style(row.locator('.luma-lines'), 'rowGap', '3px')
  console.log('PASS  both subtitle lines scale with the media and have matching half-opacity backgrounds')

  await page.keyboard.press('Alt+l')
  await panel.locator('header button[aria-pressed]').click()
  await panel.locator('details[data-appearance] > summary').click()
  assert.ok(await setting('subtitleAutoScale').isChecked())
  assert.ok(await setting('subtitleShadow').isChecked())
  assert.equal(await setting('subtitleLineGap').inputValue(), '4')
  assert.ok(await lock.isChecked())
  assert.ok(await bottom.isEnabled())
  assert.equal(await bottom.inputValue(), '10')
  await setting('subtitleAutoScale').click()
  await checkText(originalSize, translationSize, 0.5)
  assert.equal(await setting('subtitleSize').inputValue(), String(originalSize))
  assert.equal(await setting('translationSize').inputValue(), String(translationSize))
  const keys = await panel.locator('[data-appearance] [data-setting]').evaluateAll((fields) =>
    fields.map((el) => el.dataset.setting),
  )
  for (const key of keys) assert.equal(await reset(key).count(), 1)
  for (const [key, min] of [['subtitleSize', 12], ['translationSize', 10]]) {
    for (const [value, expected] of [['3', min], ['120', 96]]) {
      await setting(key).fill(value)
      await setting(key).blur()
      await waitForPopup(setting(key), (el, target) => el.valueAsNumber === target, expected)
    }
    await reset(key).click()
  }
  await checkText(originalSize, translationSize, 0.5)
  await setting('subtitleFont').press('g')
  await style(original, 'fontFamily', 'Georgia, serif')
  await reset('subtitleFont').click()
  await setting('subtitleWeight').fill('512')
  await setting('translationWeight').fill('823')
  await setting('subtitleRadius').fill('14')
  await setting('subtitleLineGap').fill('18')
  await setting('subtitleShadow').click()
  await style(original, 'fontWeight', '512')
  await style(translated, 'fontWeight', '823')
  await style(original, 'borderRadius', '14px')
  await style(translated, 'textShadow', 'none')
  await style(row.locator('.luma-lines'), 'rowGap', '18px')
  await worker.evaluate(() =>
    chrome.storage.local.set({
      uiTheme: 'light',
      subtitleColor: '#aa1100',
      translationColor: '#11cc22',
      subtitleBackgroundColor: '#102040',
      pause: 'now',
      resumeMs: 0,
    }),
  )
  await style(panel, 'colorScheme', 'light')
  await style(row.locator('[data-word]').first(), 'color', 'rgb(170, 17, 0)')
  await style(translated, 'color', 'rgb(17, 204, 34)')
  await reset('subtitleColor').click()
  await style(original, 'color', 'rgb(255, 255, 255)')
  await style(translated, 'color', 'rgb(17, 204, 34)')
  console.log('PASS  size bounds, type, colors, shadow, line spacing and independent resets')

  const stack = page.locator('.luma-caption-stack')
  for (const mode of ['block', 'none', 'line']) {
    await setting('subtitleBackground').press(mode === 'line' ? 'Home' : 'ArrowDown')
    await waitForPopup(stack, (el, target) => el.dataset.background === target, mode)
    const backgrounds = await stack.evaluate((el) => {
      const painted = (style) => style.backgroundColor !== 'rgba(0, 0, 0, 0)'
      return [
        painted(getComputedStyle(el, '::before')),
        painted(getComputedStyle(el.querySelector('[data-current] > span'))),
        painted(getComputedStyle(el.querySelector('[data-translation] > span'))),
      ]
    })
    assert.deepEqual(backgrounds, [mode === 'block', mode === 'line', mode === 'line'])
    const top = await original.boundingBox()
    const lower = await translated.boundingBox()
    assert.ok(top.x < lower.x)
    await page.evaluate(() => video.play())
    // Both the gap and the transparent side next to the shorter line keep the same pause.
    await page.mouse.move(top.x + 2, (top.y + top.height + lower.y) / 2)
    await page.waitForFunction(() => video.paused)
    await page.mouse.move(top.x + 2, lower.y + lower.height / 2)
    await page.evaluate(() => new Promise(requestAnimationFrame))
    assert.ok(await page.evaluate(() => video.paused))
    await page.mouse.move(10, 10)
    await page.waitForFunction(() => !video.paused)
    await page.evaluate(() => video.pause())
  }
  console.log('PASS  smart pause includes the gap and transparent sides in all three background modes')
  const opacity = setting('subtitleOpacity')
  // Use real range key events, allowing storage to update the controlled value between presses.
  for (const value of [40, 30, 29, 28, 27, 26, 25]) {
    await opacity.press(value >= 30 ? 'PageDown' : 'ArrowLeft')
    await waitForPopup(opacity, (input, target) => input.valueAsNumber === target, value)
  }
  await checkText(originalSize, translationSize, 0.25)
  await setting('translationSize').fill('22')
  await checkText(originalSize, 22, 0.25)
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
  await checkText(originalSize, 22, 0.25)
  await drag(corner, 44, -44)
  await waitForPopup(worker, async (size) => (await chrome.storage.local.get('subtitleSize')).subtitleSize > size, originalSize)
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
  await checkText(originalSize, translationSize, 0.5)
  await style(panel, 'colorScheme', 'light')
  await style(original, 'fontWeight', '725')
  await style(translated, 'fontWeight', '600')
  await style(translated, 'color', 'rgb(224, 224, 228)')
  assert.equal(await panel.locator('[data-reset-setting]:enabled').count(), 0)
  await worker.evaluate(() => chrome.storage.local.set({ learnColor: '#ffa000', knownColor: '#22ffcc' }))
  await page.evaluate(() => {
    video.currentTime = 11.5
  })
  await row.locator('[data-preview] [data-translation]').waitFor()
  await style(row.locator('[data-preview] [data-status="learn"]'), 'color', 'rgb(255, 160, 0)')
  await style(row.locator('[data-preview] [data-status="known"]'), 'color', 'rgb(34, 255, 204)')
  await page.evaluate(() => {
    video.currentTime = 3
  })
  await row.locator('[data-current] [data-word]').first().waitFor()
  assert.equal(await row.locator('[data-preview]').count(), 0)
  await page.evaluate(() => {
    video.currentTime = 11.5
  })
  await row.locator('[data-preview] [data-translation]').waitFor()
  await lock.click()
  await waitForPopup(lock, (input) => !input.checked)
  await drag(corner, -44, 44)
  await waitForPopup(worker, async (size) => (await chrome.storage.local.get('subtitleSize')).subtitleSize < size, originalSize)
  const smaller = await worker.evaluate(() => chrome.storage.local.get(['subtitleSize', 'translationSize']))
  assert.ok(smaller.translationSize < translationSize)
  await checkText(smaller.subtitleSize, smaller.translationSize, 0.5)
  await bottom.press('End')
  await waitForPopup(bottom, (input) => input.valueAsNumber === 90)
  assert.ok((await row.boundingBox()).y >= media.y)
  await panel.locator('details[data-appearance] > summary').click()
  await row.waitFor({ state: 'detached' })
  console.log('PASS  down-left drag shrinks both preview lines and keeps them centered during silence')

  await page.evaluate(() => {
    video.currentTime = 3
  })
  await original.waitFor()
  const options = await context.newPage()
  await options.goto(new URL('/options.html', worker.url()).href)
  await options.getByTestId('nav-player').click()
  const appearance = options.locator('[data-appearance]')
  await appearance.locator('summary').click()
  const sample = appearance.locator('.appearance-preview [data-preview]')
  const sampleText = sample.locator('[data-current] > span')
  await style(sample.locator('[data-status="learn"]'), 'color', 'rgb(255, 160, 0)')
  await style(sample.locator('[data-status="known"]'), 'color', 'rgb(34, 255, 204)')
  await appearance.locator('[data-reset-appearance]').click()
  await style(sample.locator('[data-status="known"]'), 'color', 'rgb(146, 255, 206)')
  await checkText(originalSize, translationSize, 0.5)
  const previewHeight = (await appearance.locator('.appearance-preview').boundingBox()).height
  const font = await sampleText.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  assert.ok(Math.abs(font - (originalSize * previewHeight) / 720) < 0.1)
  await appearance.locator('[data-setting="subtitleAutoScale"]').click()
  await appearance.locator('[data-setting="subtitleSize"]').fill('29')
  await style(sampleText, 'fontSize', '29px')
  await style(original, 'fontSize', '29px')
  await style(sample.locator('[data-translation] > span'), 'fontSize', translationSize + 'px')
  await appearance.locator('[data-reset-setting="subtitleSize"]').click()
  await style(sampleText, 'fontSize', originalSize + 'px')
  await style(original, 'fontSize', originalSize + 'px')
  assert.deepEqual(errors, [])
  console.log('PASS  Playback shows a scaled sample and updates the open player on edit and reset')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
