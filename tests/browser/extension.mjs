import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { waitForPopup } from './wait-for-popup.mjs'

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
  for (const seconds of [3, 3.05, 3.5, 3.95]) {
    await seek(seconds)
    if (seconds === 3.5) {
      await native.waitFor()
    } else {
      // The player can repaint its own text just after a cue ends or just before the next one.
      const flashed = await native.evaluate(async (layer, time) => {
        layer.textContent = time < 3.5 ? 'First line.' : 'Second.'
        for (let frame = 0; frame < 2; frame++) {
          await new Promise(requestAnimationFrame)
          if (layer.checkVisibility({ visibilityProperty: true })) return true
        }
        return false
      }, seconds)
      assert.equal(flashed, false, 'native captions flashed at ' + seconds)
    }
    assert.equal(await cue.count(), 0, 'unexpected Luma caption at ' + seconds)
  }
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
  const status = () =>
    popup.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
      return chrome.tabs.sendMessage(tab.id, { type: 'luma:status' })
    })
  assert.equal((await status()).count, 2)
  await popup.getByTestId('global').waitFor()
  for (const id of ['ui-language', 'translator', 'word-translator', 'clear-cache']) {
    await popup.getByTestId(id).waitFor()
  }
  for (const id of ['site', 'pause', 'resume', 'after-replay', 'dual', 'quick', 'hover-delay']) {
    assert.equal(await popup.getByTestId(id).count(), 0, id + ' should not be in the popup')
  }
  assert.equal(await popup.locator('[data-appearance], [data-shortcuts], [data-setting]').count(), 0)
  const site = page.locator('luma-site button')
  const siteIcon = site.locator('svg')
  const previous = page.locator('luma-previous button')
  const next = page.locator('luma-next button')
  const controls = page.locator('luma-site, luma-previous, luma-next')
  const openPanel = page.locator('luma-player [data-panel-open]')
  await page.evaluate(() => {
    // The native controls may be rendered after the video and the captions.
    addControls(player)
    player.addEventListener('click', () => {
      player.dataset.accidentalClick = 'true'
    })
  })
  async function checkControls(neighbor = '.btn-episodes') {
    await site.waitFor()
    await previous.waitFor()
    await next.waitFor()
    const toggle = await site.boundingBox()
    const adjacent = await page.locator('.controls-spacer + luma-site + ' + neighbor).boundingBox()
    const gap = adjacent.x - (toggle.x + toggle.width)
    assert.ok(gap > 0 && gap <= 20, 'Luma immediately precedes the first right-side control')
    assert.ok(Math.abs(toggle.y + toggle.height / 2 - adjacent.y - adjacent.height / 2) < 1)
    const play = await page.locator('.desktop-play-btn').boundingBox()
    const center = (b) => b.x + b.width / 2
    for (const [button, direction] of [
      [previous, 'backward'],
      [next, 'forward'],
    ]) {
      const step = await button.boundingBox()
      const jump = await page.locator('.desktop-seek-btn.seek-' + direction).boundingBox()
      assert.ok(step.y + step.height <= jump.y)
      const inward = (center(step) - center(jump)) / (center(play) - center(jump))
      assert.ok(inward > 0.3 && inward < 0.6, 'Phrase button sits diagonally towards play')
      for (const neighbor of [jump, play]) {
        const distance = Math.hypot(
          center(step) - center(neighbor),
          step.y + step.height / 2 - neighbor.y - neighbor.height / 2,
        )
        assert.ok(distance > (step.width + neighbor.width) * 0.54, 'Hover scale leaves a gap')
      }
    }
    assert.equal(await controls.count(), 3)
    await openPanel.waitFor()
  }
  async function checkToolbarSize(buttonSize, iconSize) {
    await page.waitForFunction(
      ([button, size, icon]) => {
        const square = (element, side) => {
          const box = element.getBoundingClientRect()
          return box.width === side && box.height === side
        }
        return [button, document.querySelector('luma-site + .control-button')].every(
          (control) => square(control, size) && square(control.querySelector('svg'), icon),
        )
      },
      [await site.elementHandle(), buttonSize, iconSize],
    )
  }
  await checkControls()
  assert.equal(await siteIcon.getAttribute('stroke'), 'currentColor')
  assert.equal(await siteIcon.getAttribute('fill'), 'none')
  assert.ok(
    await siteIcon.evaluate((svg) => {
      const shapes = [...svg.querySelectorAll('*')].filter((el) => el instanceof SVGGeometryElement)
      return (
        shapes.length > 0 &&
        shapes.every((shape) => {
          const style = getComputedStyle(shape)
          return style.stroke === 'rgb(255, 255, 255)' && style.fill === 'none'
        })
      )
    }),
  )
  const viewport = page.viewportSize()
  await checkToolbarSize(48, 28)
  await page.setViewportSize({ ...viewport, width: 960 })
  await checkToolbarSize(44, 24)
  await page.setViewportSize(viewport)
  await checkToolbarSize(48, 28)
  const slider = page.locator('.volume-slider')
  const originalSlider = await slider.boundingBox()
  const originalSite = await site.boundingBox()
  assert.equal(originalSlider.width, 120)
  await page.locator('.btn-volume').hover()
  assert.deepEqual(await slider.boundingBox(), originalSlider)
  assert.deepEqual(await site.boundingBox(), originalSite)
  await page.mouse.move(10, 10)
  await page.evaluate(() => document.body.classList.add('ui-hidden'))
  for (const button of [site, previous, next, openPanel]) assert.equal(await button.isVisible(), false)
  await page.evaluate(() => document.body.classList.remove('ui-hidden'))
  await checkControls()
  await page.locator('.btn-episodes').evaluate((button) => button.remove())
  await checkControls('.btn-settings')
  await checkToolbarSize(48, 28)
  assert.equal(await site.getAttribute('aria-pressed'), 'true')
  assert.ok(await next.isDisabled())
  await previous.click()
  await cue.filter({ hasText: 'First' }).waitFor()
  assert.equal(await video.evaluate((v) => v.currentTime), 1)
  assert.equal(await video.evaluate((v) => v.paused), true)
  assert.ok(await previous.isDisabled())
  await video.evaluate((v) => v.play())
  await next.click()
  await cue.filter({ hasText: 'Second.' }).waitFor()
  await page.waitForFunction(() => video.currentTime > 4 && video.currentTime < 6 && !video.paused)
  await video.evaluate((v) => v.pause())
  assert.equal(await page.locator('#player').getAttribute('data-accidental-click'), null)
  console.log('PASS  phrase buttons above native seek controls, boundaries and playback state')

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
  await previous.waitFor({ state: 'hidden' })
  await next.waitFor({ state: 'hidden' })
  assert.ok(await site.isVisible())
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
    player.querySelector('.player-overlay').remove()
    player.querySelector('.desktop-center-controls').remove()
    addControls(player)
  })
  await cue.waitFor()
  await checkControls()
  assert.equal(await native.isVisible(), false)

  // Chrome exposes no icon getter. Record successful updates in this profile's MV3 worker.
  const defaultIcons = await worker.evaluate(() => {
    const setIcon = chrome.action.setIcon.bind(chrome.action)
    self.toolbarIcons = []
    self.siteIcons = []
    chrome.action.setIcon = async (details) => {
      const paths = { ...details.path }
      const perTab = details.tabId !== undefined
      await setIcon(details)
      if (perTab) self.siteIcons.push(paths)
      else self.toolbarIcons.push(paths)
    }
    return chrome.runtime.getManifest().action.default_icon
  })
  const host = page.locator('luma-player')
  await site.click()
  await host.waitFor({ state: 'detached' })
  await page.locator('luma-site button[aria-pressed=false]').waitFor()
  await page.mouse.move(10, 10)
  await page.waitForFunction(
    (svg) => {
      const [r, g, b] = getComputedStyle(svg).stroke.match(/\d+/g).map(Number)
      return Math.max(r, g, b) - Math.min(r, g, b) < 12 && r > 0 && r < 255
    },
    await siteIcon.elementHandle(),
  )
  assert.equal(await controls.count(), 1)
  await native.waitFor()
  assert.equal(await native.evaluate((n) => n.style.visibility), 'visible')
  assert.equal(await video.evaluate((v) => v.currentTime), 7.5)
  await waitForPopup(worker, () => self.siteIcons.length >= 1)
  assert.equal(await worker.evaluate(() => self.toolbarIcons.length), 0)
  await popup.getByTestId('global').click()
  await site.waitFor({ state: 'detached' })
  assert.equal(await host.count(), 0)
  await waitForPopup(worker, () => self.toolbarIcons.length >= 1)
  const disabledIcons = await worker.evaluate(() => self.toolbarIcons[0])
  assert.deepEqual(await worker.evaluate(() => self.siteIcons.at(-1)), disabledIcons)
  for (const size of [16, 32]) {
    assert.match(defaultIcons[size], /\.png$/)
    assert.ok(disabledIcons[size].endsWith('disabled/' + size + '.png'))
    assert.notEqual(disabledIcons[size], defaultIcons[size])
  }
  await popup.getByTestId('global').click()
  await waitForPopup(worker, () => self.toolbarIcons.length >= 2)
  const restoredIcons = await worker.evaluate(() => self.toolbarIcons.at(-1))
  for (const size of [16, 32]) assert.equal(restoredIcons[size], defaultIcons[size])
  assert.deepEqual(await worker.evaluate(() => self.siteIcons.at(-1)), disabledIcons)
  await page.bringToFront()
  await page.locator('luma-site button[aria-pressed=false]').waitFor()
  assert.equal(await host.count(), 0)
  await site.press('Enter')
  await cue.waitFor()
  await waitForPopup(worker, () => self.siteIcons.length >= 2)
  assert.deepEqual(await worker.evaluate(() => self.siteIcons.at(-1)), defaultIcons)
  console.log('PASS  Chrome toolbar icon reflects the global switch and the kino.watch tab override')
  await checkControls()
  assert.equal(await site.getAttribute('aria-pressed'), 'true')
  assert.equal(await host.count(), 1)
  assert.equal(await video.evaluate((v) => v.currentTime), 7.5)
  assert.equal(await page.locator('#player').getAttribute('data-accidental-click'), null)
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
  await popup.reload()
  await popup.getByTestId('global').waitFor()
  assert.equal(await popup.locator('section, [data-testid="replay"]').count(), 0)
  const originalWidth = (await video.boundingBox()).width
  const panel = page.locator('.luma-panel')
  await openPanel.click()
  await panel.locator('[data-tab="saved"]').click()
  const savedLine = panel.locator('.panel-line').filter({ hasText: 'Second.' })
  await savedLine.hover()
  await savedLine.locator('[data-panel-play]').click()
  await page.waitForFunction(() => !video.paused && video.currentTime >= 4 && video.currentTime < 6)
  await page.waitForFunction(() => !video.paused && video.currentTime > 6.1)
  await video.evaluate((v) => v.pause())
  await panel.locator('header button[aria-pressed]').click()
  const settings = panel.locator('.panel-settings')
  const pause = settings.getByTestId('pause')
  const resume = settings.getByTestId('resume')
  assert.equal(await pause.inputValue(), 'end')
  assert.equal(await resume.inputValue(), '300')
  await pause.press('ArrowUp')
  await waitForPopup(pause, (select) => select.value === 'now')
  await resume.fill('0')
  await resume.blur()
  await waitForPopup(worker, async () => {
    const saved = await chrome.storage.local.get(['pause', 'resumeMs'])
    return saved.pause === 'now' && saved.resumeMs === 0
  })
  await panel.locator('[data-panel-close]').click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction((width) => video.getBoundingClientRect().width === width, originalWidth)
  assert.deepEqual(errors, [])
  console.log('PASS  streamlined popup, playback settings in the sidebar and continuous replay from Saved')

  await page.mouse.move(10, 10)
  await video.evaluate((v) => {
    v.playbackRate = 1
  })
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
  await worker.evaluate(() => chrome.storage.local.set({ resumeMs: 600 }))
  await video.evaluate((v) => v.play())
  await cue.hover()
  await page.waitForFunction(() => video.paused)
  const held = await video.evaluate((v) => v.currentTime)
  assert.ok(held < 2, `immediate pause arrived late: ${held}`)
  await page.mouse.move(10, 10)
  await site.click()
  await host.waitFor({ state: 'detached' })
  await page.waitForTimeout(700)
  assert.equal(await video.evaluate((v) => v.paused), true)
  assert.equal(await video.evaluate((v) => v.currentTime), held)
  await site.click()
  await cue.waitFor()
  await worker.evaluate(() => chrome.storage.local.set({ pause: 'off' }))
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
    addControls(newPlayer)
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
  assert.equal(await page.evaluate(() => player.querySelector('luma-site, luma-previous, luma-next')), null)
  console.log('PASS  changing episodes, old session cleanup and separate favorites')
  await page.keyboard.press('Escape')
  await page.locator('#player').evaluate((el) => el.requestFullscreen())
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), 'player')
  assert.ok(await cue.isVisible())
  await checkControls()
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
  assert.equal(await controls.count(), 0)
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
