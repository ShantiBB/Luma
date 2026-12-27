import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const nextEpisode = 'https://kino.watch/item/view/test/s1e2'
// Fit a scrollable transcript in the existing 12-second, seekable media fixture.
const transcript = `<script>
  const examples = ['Run, run!', 'She runs.', 'We ran.', 'Running home.']
  track.cues = Array.from({ length: 50 }, (_, i) => ({
    startTime: (i + 1) / 5,
    endTime: (i + 2) / 5,
    text: examples[i] ?? 'Look ahead ' + i + '.',
  }))
  addControls(player)
</script>`

const profile = await mkdtemp(resolve('.output/sidebar-'))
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
  const cdn = 'https://fixture.cdntogo.net/hls/test/subtitles/'
  const segments = [
    'WEBVTT\n\n00:00:01.226 --> 00:00:03.226\nFirst\nline.\n\n00:00:04.226 --> 00:00:06.226\nSecond.',
    'WEBVTT\n\n00:00:09.226 --> 00:00:11.226\nThey were running.',
  ]
  const fetched = []
  await context.route(/^https?:/, (route) => {
    const index = segments.findIndex((_, i) => route.request().url() === cdn + i + '.vtt')
    if (index !== -1) {
      fetched.push(index)
      return route.fulfill({
        contentType: 'text/vtt',
        body: segments[index],
        headers: { 'Access-Control-Allow-Origin': '*' },
      })
    }
    if (route.request().url() === url)
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture + transcript })
    if (route.request().url() === nextEpisode)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: fixture + '<script>addControls(player)</script>',
      })
    return route.abort()
  })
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
      return Response.json({ responseStatus: 200, responseData: { translatedText: 'ru-' + text } })
    }
    await chrome.storage.local.set({ translator: 'mymemory' })
  })

  const page = await context.newPage()
  const player = page.locator('#player')
  const video = player.locator('video')
  const toggle = player.locator('luma-player [data-panel-open]')
  const panel = player.locator('.luma-panel')
  const tab = (name) => panel.locator(`[data-tab="${name}"]`)
  const view = (name) => panel.locator(`[data-word-view="${name}"]`)
  const rankWord = (word) => panel.locator(`[data-rank-word="${word}"]`)
  const learning = panel.locator('.panel-filters [data-status="learn"]')
  const learned = panel.locator('.panel-filters [data-status="known"]')
  const unseen = panel.locator('.panel-filters [data-status="new"]')
  async function checkStatusCounts(learn, known, unstudied) {
    assert.equal(await learning.locator('b').innerText(), String(learn))
    assert.equal(await learned.locator('b').innerText(), String(known))
    if (unstudied !== undefined) assert.equal(await unseen.locator('b').innerText(), String(unstudied))
  }
  const rows = panel.locator('.panel-line')
  const current = panel.locator('[data-current-line="true"]')
  const scroll = panel.locator('.panel-scroll')
  const follow = panel.locator('[data-follow]')
  const card = player.locator('[data-dictionary]')
  async function seek(index) {
    await video.evaluate((v, i) => {
      v.pause()
      v.currentTime = (i + 1.5) / 5
    }, index)
    await current.filter({ hasText: index === 0 ? 'Run, run!' : 'Look ahead ' + index }).waitFor()
  }
  async function checkLayout(width) {
    await panel.waitFor()
    const [frame, media, sidebar] = await Promise.all([player, video, panel].map((el) => el.boundingBox()))
    assert.ok(Math.abs(sidebar.width - width) <= 1, 'expected sidebar width ' + width)
    assert.ok(Math.abs(sidebar.x + sidebar.width - frame.x - frame.width) <= 1)
    assert.ok(Math.abs(media.x + media.width - sidebar.x) <= 1, 'sidebar and video should not overlap')
    assert.equal(await toggle.count(), 0)
  }
  async function checkLauncher() {
    await toggle.waitFor()
    const [frame, button] = await Promise.all([player.boundingBox(), toggle.boundingBox()])
    assert.ok(Math.abs(frame.y + frame.height / 2 - (button.y + button.height / 2)) <= 1)
    assert.ok(Math.abs(frame.x + frame.width - button.x - button.width - 16) <= 1)
    await page.mouse.move(0, 0)
    await page.waitForFunction(
      (el) => getComputedStyle(el).color === 'rgb(182, 182, 188)',
      await toggle.elementHandle(),
    )
    await toggle.hover()
    await page.waitForFunction(
      (el) => getComputedStyle(el).color === 'rgb(255, 255, 255)',
      await toggle.elementHandle(),
    )
  }
  async function waitForScroll(atTop) {
    await page.waitForFunction(
      ([area, top]) => (top ? area.scrollTop === 0 : area.scrollTop > area.clientHeight),
      [await scroll.elementHandle(), atTop],
    )
  }
  await page.goto(url)
  await player.evaluate((el) => {
    el.parentElement.style.cssText = 'position:relative;width:900px'
    for (const name of ['settings-popup', 'chapters-popup']) {
      const menu = document.createElement('div')
      menu.className = name
      menu.style.cssText = 'position:absolute;right:24px;bottom:96px;width:320px;pointer-events:none'
      el.after(menu)
    }
  })
  async function checkMenus() {
    const media = await video.boundingBox()
    for (const selector of ['.settings-popup', '.chapters-popup']) {
      const menu = await page.locator(selector).boundingBox()
      assert.ok(
        Math.abs(menu.x + menu.width + 24 - media.x - media.width) < 1,
        selector + ' overlaps the sidebar',
      )
    }
  }
  await player.locator('.controls-spacer + luma-site + .btn-episodes').waitFor()
  await checkLauncher()
  assert.equal(await panel.isVisible(), false)
  await toggle.click()
  await checkLayout(360)
  await checkMenus()
  await seek(0)
  assert.equal(await rows.count(), 50)
  const handle = await panel.getByRole('separator').boundingBox()
  const x = handle.x + handle.width / 2
  const y = handle.y + handle.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x - 40, y, { steps: 4 })
  await page.mouse.up()
  await waitForPopup(worker, async () => (await chrome.storage.local.get('panelWidth')).panelWidth > 385)
  const width = await worker.evaluate(async () => (await chrome.storage.local.get('panelWidth')).panelWidth)
  await checkMenus()
  await panel.locator('[data-panel-close]').click()
  await panel.waitFor({ state: 'hidden' })
  assert.equal((await video.boundingBox()).width, (await player.boundingBox()).width)
  await checkMenus()
  await page.keyboard.press('Alt+l')
  await checkLayout(width)
  await page.reload()
  await checkLayout(width)
  await player.evaluate((el) => el.requestFullscreen())
  await checkLayout(width)
  await panel.locator('[data-panel-close]').click()
  await checkLauncher()
  await toggle.click()
  await checkLayout(width)
  await page.evaluate(() => document.exitFullscreen())
  await player.locator('luma-site button').click()
  await panel.waitFor({ state: 'detached' })
  assert.equal(await player.getAttribute('data-luma-panel'), null)
  assert.equal(await toggle.count(), 0)
  assert.equal((await video.boundingBox()).width, (await player.boundingBox()).width)
  await player.locator('luma-site button').click()
  await checkLayout(width)
  console.log('PASS  sidebar position, resizing, close, shortcut, persistence and fullscreen')

  await seek(40)
  await waitForScroll(false)
  await scroll.hover()
  await page.mouse.wheel(0, -5000)
  await waitForScroll(true)
  await follow.waitFor()
  const first = rows.first()
  await first.locator('[data-panel-word]').first().click()
  await card.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  assert.ok(await video.evaluate((v) => v.paused && Math.abs(v.currentTime - 8.3) < 0.001))
  await page.keyboard.press('Escape')
  await card.waitFor({ state: 'hidden' })
  await first.hover()
  await first.locator('[data-panel-play]').click()
  await page.waitForFunction(
    (v) => !v.paused && v.currentTime > 0.55 && v.currentTime < 2,
    await video.elementHandle(),
  )
  await seek(40)
  assert.equal(await scroll.evaluate((el) => el.scrollTop), 0)
  await tab('words').click()
  await tab('subtitles').click()
  await follow.waitFor()
  assert.equal(await scroll.evaluate((el) => el.scrollTop), 0)
  await follow.click()
  await follow.waitFor({ state: 'hidden' })
  await waitForScroll(false)
  await seek(0)
  await waitForScroll(true)
  console.log('PASS  manual scroll survives word clicks and continuous replay until explicitly resumed')

  await worker.evaluate(() => chrome.storage.local.set({ dualSubtitles: true }))
  await first.getByText('ru-Run, run!', { exact: true }).waitFor()
  await rows.nth(1).getByText('ru-She runs.', { exact: true }).waitFor()
  const translated = await worker.evaluate(() => self.lines)
  assert.equal(translated.filter((text) => text === 'Run, run!').length, 1)
  assert.ok(!translated.includes('Look ahead 49.'))
  await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await follow.waitFor()
  await rows.last().getByText('ru-Look ahead 49.', { exact: true }).waitFor()
  assert.ok(!(await worker.evaluate(() => self.lines)).includes('Look ahead 22.'))
  await follow.click()
  await waitForScroll(true)
  await worker.evaluate(() => chrome.storage.local.set({ dualSubtitles: false }))
  await first.getByText('ru-Run, run!', { exact: true }).waitFor({ state: 'hidden' })
  console.log('PASS  dual subtitles share cached translations with the overlay and skip offscreen rows')

  async function toggleFirstStar(pressed) {
    await first.hover()
    // Saving can finish before click() returns. Check sibling stars at every intermediate render.
    const watch = await panel.evaluateHandle((panel) => {
      let flash = null
      function inspect() {
        const stars = panel.querySelectorAll('[data-panel-star]')
        if (stars.length < 2) throw new Error('Expected other transcript stars')
        for (let i = 1; i < stars.length; i++) {
          const star = stars[i]
          const opacity = getComputedStyle(star).opacity
          const pressed = star.getAttribute('aria-pressed')
          if (opacity !== '0' || pressed !== 'false' || star.disabled)
            flash ??= { row: i + 1, opacity, pressed, disabled: star.disabled }
        }
      }
      inspect()
      const observer = new MutationObserver(inspect)
      observer.observe(panel, { subtree: true, attributes: true, childList: true })
      return () => {
        observer.disconnect()
        inspect()
        return flash
      }
    })
    await first.locator(`[data-panel-star][aria-pressed="${!pressed}"]`).click()
    await first.locator(`[data-panel-star][aria-pressed="${pressed}"]:enabled`).waitFor()
    const flash = await watch.evaluate((stop) => stop())
    await watch.dispose()
    assert.deepEqual(flash, null, 'Toggling one star must leave other unsaved stars hidden and enabled')
  }
  await toggleFirstStar(true)
  console.log('PASS  starring a subtitle leaves other stars hidden throughout the save')

  await tab('words').click()
  assert.equal(await view('rank').getAttribute('aria-pressed'), 'true')
  const bands = panel.locator('[data-rank-from]')
  assert.deepEqual(
    await bands.evaluateAll((els) => els.map((el) => [el.dataset.rankFrom, el.dataset.rankTo])),
    [
      ['1', '100'],
      ['101', '200'],
      ['501', '700'],
    ],
  )
  const bandRow = (from, min) =>
    panel
      .locator(`[data-rank-from="${from}"] [data-count-min="${min}"] [data-rank-word]`)
      .evaluateAll((els) => els.map((el) => el.dataset.rankWord))
  assert.deepEqual(await bandRow(1, 1), ['she', 'we'])
  assert.deepEqual(await bandRow(1, 20), ['look'])
  assert.deepEqual(await bandRow(101, 5), ['run'])
  assert.deepEqual(await bandRow(101, 1), ['home'])
  assert.deepEqual(await bandRow(501, 20), ['ahead'])
  assert.equal(await panel.locator('[data-rank-word]').count(), 6)
  await checkStatusCounts(0, 0, 6)
  for (const filter of [learned, learning, unseen]) assert.ok(await filter.locator('svg').isVisible())
  const top = bands.first().locator('summary')
  await top.click()
  assert.ok(await rankWord('look').isHidden())
  assert.ok(await rankWord('run').isVisible())
  await top.click()
  assert.ok(await rankWord('look').isVisible())
  await rankWord('run').click()
  await card.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  assert.match(await card.locator('[data-word-info]').innerText(), /^Rank 1\d\d · In this video 5×$/)
  await page.keyboard.press('Escape')
  await card.waitFor({ state: 'hidden' })
  console.log('PASS  rank bands group lemmas by count and open the dictionary from the word')

  await view('video').click()
  assert.equal((await view('video').innerText()).trim(), 'Count in video')
  assert.equal(await bands.count(), 0)
  assert.deepEqual(
    await panel
      .locator('[data-count-min]')
      .evaluateAll((els) =>
        els.map((row) => [
          row.dataset.countMin,
          ...[...row.querySelectorAll('[data-group]')].map((button) => button.dataset.group),
        ]),
      ),
    [
      ['20', 'ahead', 'look'],
      ['5', 'run'],
      ['1', 'home', 'she', 'we'],
    ],
  )
  const group = panel.locator('[data-group="run"]')
  const examples = panel.locator('[data-word-examples="run"]')
  const homeExamples = panel.locator('[data-word-examples="home"]')
  assert.equal(await group.getAttribute('data-count'), '5')
  assert.equal(await group.getAttribute('data-status'), 'new')
  assert.equal(await panel.locator('[data-word-examples]').count(), 0)
  await group.click()
  assert.equal(await card.locator('[data-word-info]').innerText(), 'In this video 5×')
  await card.locator('[data-show-examples]').click()
  await card.waitFor({ state: 'hidden' })
  await examples.waitFor()
  assert.equal(await examples.locator('.panel-line').count(), 4)
  assert.match(await examples.locator('.panel-forms').innerText(), /run\s*2×/)
  await panel.locator('[data-group="home"]').click()
  await card.locator('[data-show-examples]').waitFor()
  // A queued scroll from bringing the word into view must leave the card
  // open, but actually moving its anchor must dismiss it.
  await scroll.evaluate((el) => {
    if (el.scrollHeight <= el.clientHeight) throw new Error('Expected scrollable examples')
    el.scrollTop = el.scrollTop ? 0 : el.scrollHeight
  })
  await card.waitFor({ state: 'hidden' })
  await panel.locator('[data-group="home"]').click()
  await card.locator('[data-show-examples]').click()
  await homeExamples.waitFor()
  assert.equal(await homeExamples.locator('.panel-line').count(), 1)
  assert.ok(await examples.isVisible())
  await homeExamples.locator('[data-close-examples]').click()
  await homeExamples.waitFor({ state: 'hidden' })
  assert.ok(await examples.isVisible())
  console.log('PASS  video counts merge ranks and the dictionary opens independent inline examples')

  await group.click()
  await card.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  assert.ok(await examples.isVisible())
  await card.locator('[data-status="learn"]').click()
  await card.locator('[data-status="learn"][aria-pressed="true"]').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await group.getAttribute('data-status'), 'learn')
  await checkStatusCounts(1, 0, 5)
  await unseen.click()
  assert.equal(await panel.locator('[data-group]').count(), 5)
  assert.equal(await group.count(), 0)
  assert.equal(await examples.count(), 0)
  await learning.click()
  assert.equal(await panel.locator('[data-group]').count(), 1)
  assert.ok(await group.isVisible())
  await learning.click()
  await view('rank').click()
  assert.equal(await rankWord('run').getAttribute('data-status'), 'learn')
  await learning.click()
  assert.equal(await bands.count(), 1)
  assert.equal(await bands.getAttribute('data-rank-from'), '101')
  assert.equal(await panel.locator('[data-rank-word]').count(), 1)
  await unseen.click()
  assert.equal(await rankWord('run').count(), 0)
  assert.equal(await panel.locator('[data-rank-word][data-status="new"]').count(), 5)
  await checkStatusCounts(1, 0, 5)
  await unseen.click()
  assert.equal(await panel.locator('[data-rank-word]').count(), 6)
  console.log('PASS  new and learning filters reflect one global mark across both video word views')

  await tab('saved').click()
  assert.equal(await rows.count(), 1)
  assert.ok(await first.locator('[data-panel-star][aria-pressed="true"]').isVisible())
  assert.equal(
    await panel.locator('[data-saved-word], [data-all-words], [data-word-view], .panel-filters').count(),
    0,
  )
  await tab('words').click()
  await view('library').click()
  const allWords = panel.locator('[data-all-words]')
  const inVideo = panel.locator('[data-word-scope="video"]')
  const other = panel.locator('[data-word-scope="other"]')
  assert.equal(await allWords.isChecked(), false)
  const saved = panel.locator('[data-saved-word="run"]')
  await saved.waitFor()
  await checkStatusCounts(1, 0)
  await learned.click()
  await saved.waitFor({ state: 'hidden' })
  assert.equal(await rows.count(), 0, 'Starred phrases belong only to the Saved tab')
  await checkStatusCounts(1, 0)
  await learned.click()
  await saved.click()
  await panel.locator('[data-delete-example]').waitFor()
  assert.equal(await rows.filter({ hasText: 'Run, run!' }).count(), 1)
  assert.equal(await rows.filter({ hasText: 'She runs.' }).count(), 0)
  await panel.locator('[data-set-status="known"]').click()
  await saved.locator('[data-status="known"]').waitFor()
  await checkStatusCounts(0, 1)
  await allWords.check()
  await rows.filter({ hasText: 'She runs.' }).waitFor()
  assert.equal(await rows.count(), 4)
  await saved.click()
  assert.equal(await rows.count(), 0)
  await learning.click()
  await saved.waitFor({ state: 'hidden' })
  await learned.click()
  await saved.waitFor()
  await tab('subtitles').click()
  await toggleFirstStar(false)
  await tab('saved').click()
  assert.equal(await rows.count(), 0)
  assert.equal(await saved.count(), 0)
  await tab('words').click()
  await view('library').click()
  await saved.locator('[data-status="known"]').waitFor()
  console.log('PASS  independent video examples and library entries survive removing a starred phrase')

  await tab('subtitles').click()
  await rows.nth(1).locator('[data-panel-word]').last().click()
  await card.locator('[data-save-example]:enabled').click()
  await card.locator('[data-save-example]:disabled').waitFor()
  await page.keyboard.press('Escape')
  await tab('words').click()
  await view('library').click()
  await saved.click()
  assert.equal(await rows.count(), 2)
  await rows.filter({ hasText: 'She runs.' }).getByText('ru-She runs.', { exact: true }).waitFor()
  await rows.filter({ hasText: 'She runs.' }).locator('[data-delete-example]').click()
  await rows.filter({ hasText: 'She runs.' }).waitFor({ state: 'hidden' })
  assert.equal(await rows.count(), 1)
  await saved.locator('[data-status="known"]').waitFor()
  console.log('PASS  adding and deleting a second example retains the word and its other example')

  // Save a second word that won't occur in the next episode.
  await view('rank').click()
  await learned.click()
  assert.equal(await panel.locator('[data-rank-word]').count(), 1)
  assert.equal(await rankWord('run').getAttribute('data-status'), 'known')
  await learned.click()
  await rankWord('home').click()
  await card.locator('[data-status="learn"]').click()
  await card.locator('[data-status="learn"][aria-pressed="true"]').waitFor()
  await page.keyboard.press('Escape')
  assert.equal(await rankWord('home').getAttribute('data-status'), 'learn')
  await checkStatusCounts(1, 1, 4)
  await view('library').click()
  const home = panel.locator('[data-saved-word="home"]')
  await home.waitFor()
  await checkStatusCounts(1, 1)
  await learning.click()
  await saved.waitFor({ state: 'hidden' })
  assert.ok(await home.isVisible())
  assert.equal(await inVideo.locator('h4 span').innerText(), '1')
  await checkStatusCounts(1, 1)
  await learning.click()
  await saved.waitFor()
  assert.equal(await inVideo.locator('h4 span').innerText(), '2')
  assert.equal(await other.count(), 0)
  console.log('PASS  current video filters update counts and leave saved phrases independent')

  await tab('subtitles').click()
  await page.evaluate(() => {
    track.cues = track.cues.concat(
      Array.from({ length: 1000 }, (_, i) => ({
        startTime: 11 + i,
        endTime: 12 + i,
        text: 'Late line ' + i + '.',
      })),
    )
    track.dispatchEvent(new Event('cue-change'))
  })
  await rows.nth(1049).waitFor({ state: 'attached' })
  assert.ok((await panel.locator('[data-panel-word]').count()) < 500)
  await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight))
  await rows.last().locator('[data-panel-word]').first().click()
  await card.waitFor()
  await page.keyboard.press('Escape')
  console.log('PASS  long transcripts render interactive words near the viewport')

  await page.goto(nextEpisode)
  await checkLayout(width)
  const overlay = player.locator('luma-player [data-current]')
  async function checkHighlight(seconds, line, speaking = false) {
    await video.evaluate(
      (v, position) =>
        new Promise((resolve) => {
          v.pause()
          v.addEventListener('seeked', () => resolve(), { once: true })
          v.currentTime = position
        }),
      seconds,
    )
    if (speaking) await overlay.filter({ hasText: line }).waitFor()
    else await overlay.waitFor({ state: 'detached' })
    if (line) await current.filter({ hasText: line }).waitFor()
    else await current.waitFor({ state: 'detached' })
    assert.equal(await current.count(), line ? 1 : 0, 'Transcript highlight at ' + seconds)
  }
  await checkHighlight(2, 'First', true)
  await checkHighlight(3, 'First')
  await checkHighlight(4, 'Second', true)
  await checkHighlight(8, 'Second')
  await checkHighlight(3.5, 'First')
  await checkHighlight(0.5, null)
  console.log(
    'PASS  transcript keeps the previous line in gaps and after the last cue without extending the overlay',
  )

  await tab('words').click()
  const partial = panel.locator('[data-partial-transcript]')
  await partial.waitFor()
  assert.match(await partial.innerText(), /По загруженной части|Based on loaded subtitles only/)
  await view('library').click()
  await allWords.check()
  await saved.locator('[data-status="known"]').waitFor()
  assert.equal(await inVideo.count(), 0)
  assert.equal(await other.locator('h4 span').innerText(), '2')
  assert.equal(await saved.getAttribute('data-absent'), 'true')
  await saved.click()
  assert.equal(await rows.count(), 0)
  await allWords.uncheck()
  await saved.waitFor({ state: 'hidden' })
  // The mark was created on a different episode. No starred phrases or saved
  // examples exist here, and the matching row is not the active caption.
  await page.evaluate((base) => {
    track.label = 'ENG #27'
    const fragments = [
      { start: 0, end: 7, url: base + '0.vtt' },
      { start: 7, end: 12, url: base + '1.vtt' },
    ]
    player.provider = {
      instance: {
        subtitleTrack: 0,
        subtitleTracks: [{ name: track.label, lang: track.language, details: { live: false, fragments } }],
      },
    }
    player.dispatchEvent(new Event('text-track-change'))
  }, cdn)
  await saved.locator('[data-status="known"]').waitFor()
  assert.deepEqual(fetched, [0, 1])
  await partial.waitFor({ state: 'detached' })
  console.log('PASS  word counts are marked as partial until every subtitle segment is processed')
  assert.equal(await panel.locator('[data-saved-word]').count(), 1)
  assert.equal(await panel.locator('.panel-section h3 span').first().innerText(), '1')
  await checkStatusCounts(0, 1)
  await learned.click()
  await allWords.check()
  assert.equal(await learned.getAttribute('aria-pressed'), 'true')
  await checkStatusCounts(1, 1)
  assert.equal(await other.count(), 0)
  await learned.click()
  await home.waitFor()
  assert.deepEqual(
    await panel.locator('[data-word-scope]').evaluateAll((els) => els.map((el) => el.dataset.wordScope)),
    ['video', 'other'],
  )
  assert.equal(await inVideo.locator('h4 span').innerText(), '1')
  assert.equal(await other.locator('h4 span').innerText(), '1')
  assert.ok(await inVideo.locator('[data-saved-word="run"]').isVisible())
  assert.ok(await other.locator('[data-saved-word="home"][data-absent="true"]').isVisible())
  await learning.click()
  assert.equal(await inVideo.count(), 0)
  assert.ok(await home.isVisible())
  await allWords.uncheck()
  assert.equal(await learning.getAttribute('aria-pressed'), 'true')
  await checkStatusCounts(0, 1)
  assert.equal(await panel.locator('[data-saved-word]').count(), 0)
  await learning.click()
  console.log('PASS  all words groups video matches first and preserves filters across scope changes')
  await saved.click()
  await rows.filter({ hasText: 'They were running.' }).waitFor()
  assert.equal(await rows.count(), 1)
  assert.equal(await panel.locator('[data-delete-example]').count(), 0)
  await video.evaluate((v) =>
    v.addEventListener(
      'seeking',
      () => {
        v.dataset.seekTime = String(v.currentTime)
      },
      { once: true },
    ),
  )
  await rows.locator('[data-panel-play]').click()
  await page.waitForFunction(
    (v) => !v.paused && v.currentTime >= 9 && !!v.dataset.seekTime,
    await video.elementHandle(),
  )
  const startedAt = Number(await video.getAttribute('data-seek-time'))
  assert.ok(Math.abs(startedAt - 9) < 0.1, 'Expected calibrated seek to 9, got ' + startedAt)
  await video.evaluate((v) => v.pause())
  await page.evaluate(() => {
    track.cues.push({ startTime: 9, endTime: 11, text: 'They were running.' })
    track.dispatchEvent(new Event('cue-change'))
  })
  await player.locator('[data-current]').filter({ hasText: 'They were running.' }).waitFor()
  await view('video').click()
  await group.waitFor()
  assert.equal(await group.getAttribute('data-count'), '1')
  assert.equal(await group.getAttribute('data-status'), 'known')
  console.log(
    'PASS  the word library finds marked forms in other episodes without a saved example or phrase',
  )
  await panel.locator('header button[aria-pressed]').click()
  await panel.locator('details[data-shortcuts] > summary').click()
  await panel.locator('[data-hotkey="panelHotkey"]').press('Alt+k')
  await waitForPopup(
    worker,
    async () => (await chrome.storage.local.get('panelHotkey')).panelHotkey === 'Alt+K',
  )
  await page.keyboard.press('Alt+k')
  await panel.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
  console.log('PASS  episode persistence, global words without unrelated examples and custom shortcut')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
