import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
// A short path keeps Chrome's IndexedDB files below the Windows path limit.
const profile = await mkdtemp(resolve('.output/test-profile-'))
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`],
})
try {
  context.setDefaultTimeout(4000)
  const errors = []
  context.on('console', (msg) => {
    if (msg.type() === 'error' || process.env.DEBUG_LUMA) console.log(msg.type(), msg.text().slice(0, 200))
  })
  context.on('weberror', (err) => errors.push(err.error().message))
  await context.route(/^https?:/, (route) => {
    if (route.request().url() === 'https://kino.watch/item/view/test/s1e1') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture })
    }
    return route.abort()
  })
  const page = await context.newPage()
  await page.goto('https://kino.watch/item/view/test/s1e1')
  const cue = page.locator('luma-player [data-current]')
  const native = page.locator('.player-captions')
  const video = page.locator('#player video')
  async function seek(seconds) {
    await video.evaluate(
      (v, t) =>
        new Promise((resolve) => {
          v.addEventListener('seeked', resolve, { once: true })
          v.currentTime = t
        }),
      seconds,
    )
  }
  await seek(1.7)
  await cue.waitFor()
  assert.equal(await cue.textContent(), 'First\nline.')
  assert.equal(await native.isVisible(), false)
  await seek(3.2)
  await cue.waitFor({ state: 'hidden' })
  await native.waitFor()
  await seek(4.5)
  await cue.waitFor()
  assert.equal(await cue.textContent(), 'Second.')
  assert.deepEqual(errors, [])
  console.log('PASS  MAIN → ISOLATED, selected track, timing, seek and caption fallback')

  const row = page.locator('luma-player .luma-row')
  const star = row.locator('[data-star]')
  const word = cue.locator('[data-word]').first()
  async function waitForControls(opacity) {
    await page.waitForFunction(
      ({ row, opacity }) => {
        const buttons = row.querySelectorAll(':scope > button, [data-translate]')
        return buttons.length === 3 && [...buttons].every((b) => getComputedStyle(b).opacity === opacity)
      },
      { row: await row.elementHandle(), opacity },
    )
  }
  await waitForControls('0')
  await page.evaluate(() => document.fonts.ready)
  assert.ok(
    await page.evaluate(() =>
      [...document.fonts].some((font) => font.family.includes('Luma Roboto') && font.status === 'loaded'),
    ),
  )
  const original = await word.boundingBox()
  await word.hover()
  await waitForControls('1')
  const font = await word.evaluate((el) => parseFloat(getComputedStyle(el).fontSize))
  for (const [action, ratio] of Object.entries({ replay: 0.75, star: 5 / 6, translate: 0.625 })) {
    const icon = await row.locator(`[data-${action}] svg`).boundingBox()
    assert.ok(Math.abs(icon.width - font * ratio) < 0.02 && icon.height === icon.width, action)
  }
  const background = await word.evaluate((el) => getComputedStyle(el).backgroundColor)
  const [red, green, blue, alpha = 1] = background.match(/[\d.]+/g).map(Number)
  assert.ok(alpha > 0 && Math.max(red, green, blue) - Math.min(red, green, blue) < 12, background)
  assert.deepEqual(await word.boundingBox(), original)
  await page.evaluate(() => {
    player.addEventListener('click', () => {
      player.dataset.accidentalClick = 'true'
    })
  })
  await star.click()
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  assert.equal(await page.locator('#player').getAttribute('data-accidental-click'), null)
  await page.mouse.move(10, 10)
  await waitForControls('0')
  assert.deepEqual(await word.boundingBox(), original)
  assert.equal(await star.getAttribute('aria-pressed'), 'true')
  await word.press('Tab')
  await page.waitForFunction(
    (button) => button.matches(':focus-visible') && getComputedStyle(button).opacity === '1',
    await row.locator('[data-translate]').elementHandle(),
  )
  console.log('PASS  hover, stable word geometry, hidden saved star and visible keyboard focus')
  await page.reload()
  await seek(4.5)
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  await cue.hover()
  await star.click()
  await page.locator('luma-player [data-star][aria-pressed=false]').waitFor()
  assert.deepEqual(errors, [])
  console.log('PASS  stored phrase persists across reload and can be removed')

  const worker = context.serviceWorkers()[0]
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)
  await page.bringToFront()
  const send = async (payload) =>
    popup.evaluate(async (msg) => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      return chrome.tabs.sendMessage(tab.id, msg)
    }, payload)
  const status = () => send({ type: 'luma:status' })
  assert.equal((await status()).count, 2)
  await page.evaluate(() => {
    track.cues.push({ startTime: 7, endTime: 8, text: '<i>Third</i>.' })
    track.dispatchEvent(new Event('add-cue'))
  })
  await seek(7.5)
  await cue.waitFor()
  assert.equal(await cue.textContent(), 'Third.')
  assert.equal((await status()).count, 3)
  await page.evaluate(() => {
    player.textTracks.selected = Object.assign(new EventTarget(), {
      language: 'rus',
      mode: 'showing',
      cues: [{ startTime: 7, endTime: 8, text: 'Alternate.' }],
    })
    player.textTracks.dispatchEvent(new Event('change'))
  })
  await page.getByText('Alternate.', { exact: true }).waitFor()
  assert.equal((await status()).count, 1)
  await page.evaluate(() => {
    player.textTracks.selected = null
    player.textTracks.dispatchEvent(new Event('change'))
  })
  await native.waitFor()
  assert.equal(await cue.count(), 0)
  await page.evaluate(() => {
    player.textTracks.selected = track
    player.textTracks.dispatchEvent(new Event('change'))
  })
  await cue.waitFor()
  assert.equal(await cue.textContent(), 'Third.')
  console.log('PASS  deduplication, incremental load, language switch and missing track')

  await page.evaluate(() => {
    const newLayer = document.createElement('media-captions')
    newLayer.className = 'player-captions'
    newLayer.textContent = 'Replacement'
    newLayer.style.visibility = 'visible'
    player.querySelector('.player-captions').replaceWith(newLayer)
    player.querySelector('luma-player').remove()
  })
  await cue.waitFor()
  assert.equal(await native.isVisible(), false)

  const host = page.locator('luma-player')
  await popup.getByTestId('site').click()
  await host.waitFor({ state: 'detached' })
  await native.waitFor()
  assert.equal(await native.evaluate((n) => n.style.visibility), 'visible')
  assert.equal(await video.evaluate((v) => v.currentTime), 7.5)
  await popup.getByTestId('global').click()
  await popup.getByTestId('site').click()
  assert.equal(await host.count(), 0)
  await popup.getByTestId('global').click()
  await cue.waitFor()
  assert.equal(await host.count(), 1)
  assert.equal(await video.evaluate((v) => v.currentTime), 7.5)
  console.log('PASS  global and per-site settings, teardown and reactivation')

  await page.mouse.move(10, 10)
  await seek(2.4)
  await video.evaluate((v) => v.play())
  await cue.hover()
  await page.waitForFunction(() => video.paused)
  assert.equal(await cue.textContent(), 'First\nline.')
  const stopped = await video.evaluate((v) => v.currentTime)
  assert.ok(stopped >= 2.999 && stopped < 3.2, `Paused at ${stopped}`)
  await page.mouse.move(10, 10)
  await page.waitForFunction(() => !video.paused)
  await video.evaluate((v) => v.pause())
  await seek(4.5)
  await cue.hover()
  await page.mouse.move(10, 10)
  await page.waitForTimeout(450)
  assert.equal(await video.evaluate((v) => v.paused), true)
  assert.equal(await video.evaluate((v) => v.currentTime), 4.5)
  console.log('PASS  end pause, delayed resume and manual pause')

  await video.evaluate((v) => {
    v.playbackRate = 2
  })
  await cue.hover()
  await row.locator('[data-replay]').click()
  await page.waitForFunction(() => video.paused && video.currentTime >= 5.999)
  assert.equal(await cue.textContent(), 'Second.')
  await cue.hover()
  await star.click()
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  assert.equal((await status()).phrases.length, 1)
  assert.equal(await send({ type: 'luma:replay', startMs: 4000, endMs: 6000 }), true)
  await page.waitForFunction(() => !video.paused && video.currentTime > 6.1)
  await video.evaluate((v) => v.pause())
  assert.deepEqual(errors, [])
  console.log('PASS  replay at 2x and continuous playback from saved phrases')

  await page.mouse.move(10, 10)
  await video.evaluate((v) => {
    v.playbackRate = 1
  })
  await popup.getByTestId('pause').selectOption('now')
  await popup.getByTestId('resume').fill('0')
  await page.bringToFront()
  await seek(4.2)
  await cue.filter({ hasText: 'Second.' }).waitFor()
  const replay = await row.locator('[data-replay] svg').boundingBox()
  const caption = await cue.boundingBox()
  const favorite = await star.locator('svg').boundingBox()
  const translate = await row.locator('[data-translate] svg').boundingBox()
  const middle = (box) => box.x + box.width / 2
  const gap = (a, b) => (a.x + a.width + b.x) / 2
  const points = {
    outsideLeft: replay.x - 1,
    replay: middle(replay),
    beforeText: gap(replay, caption),
    text: middle(caption),
    afterText: gap(caption, favorite),
    star: middle(favorite),
    betweenActions: gap(favorite, translate),
    translate: middle(translate),
    outsideRight: translate.x + translate.width + 1,
  }
  await video.evaluate((v) => v.play())
  const pausedAt = []
  for (const [name, x] of Object.entries(points)) {
    await page.mouse.move(x, replay.y + replay.height / 2)
    // Let the zero-delay resume timer fire even in a gap between controls.
    const paused = await video.evaluate(async (v) => {
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      return v.paused
    })
    if (paused) pausedAt.push(name)
  }
  await video.evaluate((v) => v.pause())
  assert.deepEqual(pausedAt, [
    'replay',
    'beforeText',
    'text',
    'afterText',
    'star',
    'betweenActions',
    'translate',
  ])
  console.log('PASS  immediate pause spans the icons, subtitle and gaps, ending at the visible edges')

  await page.mouse.move(10, 10)
  await seek(1.2)
  await popup.getByTestId('resume').fill('600')
  await page.bringToFront()
  await video.evaluate((v) => v.play())
  await cue.hover()
  await page.waitForFunction(() => video.paused)
  const held = await video.evaluate((v) => v.currentTime)
  assert.ok(held < 2, `immediate pause arrived late: ${held}`)
  await page.mouse.move(10, 10)
  // Avoid waiting for animation frames in a background tab while the 600ms timer runs.
  await popup.getByTestId('site').evaluate((input) => input.click())
  await host.waitFor({ state: 'detached' })
  await page.waitForTimeout(700)
  assert.equal(await video.evaluate((v) => v.paused), true)
  assert.equal(await video.evaluate((v) => v.currentTime), held)
  await popup.getByTestId('site').click()
  await cue.waitFor()
  await popup.getByTestId('pause').selectOption('off')
  await page.bringToFront()
  await video.evaluate((v) => v.play())
  await cue.hover()
  await page.waitForFunction(() => video.currentTime > 3.1)
  await video.evaluate((v) => v.pause())
  console.log('PASS  immediate pause, cancellation on disable and off mode')

  await seek(4.5)
  await page.locator('luma-player [data-star][aria-pressed=true]').waitFor()
  await page.evaluate(() => {
    history.pushState({}, '', '/item/view/test/s1e2')
    const newPlayer = player.cloneNode(false)
    const provider = document.createElement('media-provider')
    const newVideo = video.cloneNode()
    provider.append(newVideo)
    const layer = document.createElement('media-captions')
    layer.className = 'player-captions'
    layer.textContent = 'Other native'
    newPlayer.textTracks = Object.assign(new EventTarget(), {
      selected: Object.assign(new EventTarget(), {
        language: 'eng',
        mode: 'showing',
        cues: [{ startTime: 4, endTime: 6, text: 'New episode.' }],
      }),
    })
    newPlayer.append(provider, layer)
    player.replaceWith(newPlayer)
    track.cues.push({ startTime: 4, endTime: 6, text: 'Old data' })
    track.dispatchEvent(new Event('add-cue'))
  })
  await video.evaluate(
    (v) => new Promise((resolve) => (v.readyState > 0 ? resolve() : (v.onloadedmetadata = resolve))),
  )
  await seek(4.5)
  await page.getByText('New episode.', { exact: true }).waitFor()
  assert.equal(await host.count(), 1)
  assert.equal(await star.getAttribute('aria-pressed'), 'false')
  assert.equal((await status()).count, 1)
  assert.equal((await status()).phrases.length, 0)
  assert.equal(
    await page.evaluate(() => player.querySelector('.player-captions').style.visibility),
    'visible',
  )
  assert.equal(await page.evaluate(() => player.querySelector('luma-player')), null)
  console.log('PASS  changing episodes, old session cleanup and separate favorites')
  await page.keyboard.press('Escape')
  await page.locator('#player').evaluate((el) => el.requestFullscreen())
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'player')
  assert.ok(await cue.isVisible())
  await page.evaluate(() => document.exitFullscreen())
  assert.deepEqual(errors, [])
  console.log('PASS  fullscreen with the player as fullscreen container')

  // Reload the actual MV3 extension while a word lookup is pending in the old tab.
  await popup.close()
  const extensions = await context.newPage()
  await extensions.goto('chrome://extensions/')
  const extensionId = new URL(worker.url()).hostname
  await extensions.evaluate(async (id) => {
    await chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true })
    await chrome.developerPrivate.updateExtensionConfiguration({ extensionId: id, errorCollection: true })
  }, extensionId)
  await page.bringToFront()
  await word.hover()
  await worker.evaluate(() => chrome.runtime.reload())
  await host.waitFor({ state: 'detached' })
  await native.waitFor()
  assert.equal(await native.evaluate((el) => getComputedStyle(el).visibility), 'visible')
  // Isolated-world errors can be visible on Chrome's Errors page alone.
  const invalidations = await extensions.evaluate(async (id) => {
    const info = await chrome.developerPrivate.getExtensionInfo(id)
    return info.runtimeErrors
      .map((error) => error.message)
      .filter((message) => message.includes('Extension context invalidated'))
  }, extensionId)
  assert.deepEqual(invalidations, [])
  assert.deepEqual(errors, [])
  console.log('PASS  extension reload restores native captions without stale Chrome API calls')
} finally {
  await context.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
