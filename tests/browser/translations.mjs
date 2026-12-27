import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const fake = { deepl: 'offline-deepl:fx', google: 'offline-google', password: 'offline-password' }
const profile = await mkdtemp(resolve('.output/translations-'))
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
  context.on('weberror', (err) => errors.push(err.error().message))
  await context.route(/^https?:/, (route) => {
    if (route.request().url() === url && route.request().resourceType() === 'document') {
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: fixture })
    }
    return route.abort()
  })

  // MV3 worker fetches are separate from page routes. Only packaged icons may use native fetch.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  assert.ok(worker.url().startsWith('chrome-extension://'))
  await worker.evaluate(
    ({ deepl, google }) => {
      self.calls = []
      self.exhausted = false
      const localFetch = self.fetch.bind(self)
      self.fetch = async (input, init) => {
        const request = new Request(input, init)
        if (request.url.startsWith(chrome.runtime.getURL('icon/'))) return localFetch(request)
        const isDeepL = request.url === 'https://api-free.deepl.com/v2/translate'
        const isGoogle = request.url === 'https://translation.googleapis.com/language/translate/v2'
        if ((!isDeepL && !isGoogle) || request.method !== 'POST') {
          self.calls.push({ provider: 'unexpected' })
          throw new Error('Unmocked network request')
        }
        const body = await request.json()
        const authorized = isDeepL
          ? request.headers.get('authorization') === 'DeepL-Auth-Key ' + deepl
          : request.headers.get('x-goog-api-key') === google
        const text = isDeepL ? body.text[0] : body.q
        const provider = isDeepL ? 'deepl' : 'google'
        self.calls.push({ provider, text, authorized })
        if (!authorized) return Response.json({}, { status: 403 })
        if (isDeepL && self.exhausted) return Response.json({}, { status: 456 })
        const translated = provider + '-fixture-' + text
        return Response.json(
          isDeepL
            ? { translations: [{ text: translated }] }
            : { data: { translations: [{ translatedText: translated }] } },
        )
      }
    },
    { deepl: fake.deepl, google: fake.google },
  )
  const calls = () => worker.evaluate(() => self.calls)

  const page = await context.newPage()
  await page.goto(url)
  const ui = page.locator('luma-player')
  const word = ui.locator('[data-word]').first()
  const tooltip = ui.locator('[data-tooltip]')
  const dictionary = ui.locator('[data-dictionary]')
  const line = ui.locator('[data-translation]')
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)
  const field = (id) => popup.getByTestId(id)
  await page.bringToFront()
  const tab = await popup.evaluate(
    async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
  )

  async function seek(seconds, text) {
    await page.mouse.move(5, 5)
    await page.locator('#player video').evaluate((video, position) => {
      video.currentTime = position
    }, seconds)
    await word.filter({ hasText: text }).waitFor()
  }
  async function savePhrase() {
    await ui.locator('[data-current]').hover()
    await ui.locator('[data-star][aria-pressed=false]').click()
    await ui.locator('[data-star][aria-pressed=true]').waitFor()
  }
  async function toggleTranslation() {
    await ui.locator('[data-current]').hover()
    await ui.locator('[data-translate]').click()
  }
  async function waitForPhrase(startMs, translation) {
    await popup.waitForFunction(
      async ({ tab, startMs, translation }) => {
        const status = await chrome.tabs.sendMessage(tab, { type: 'luma:status' })
        return status?.phrases.some((p) => p.startMs === startMs && p.translation === translation)
      },
      { tab, startMs, translation },
      { polling: 100 },
    )
  }

  await seek(4.5, 'Second')
  await word.click()
  await dictionary.locator('a[href*="deepl.com"]').waitFor()
  await dictionary.locator('a[href*="translate.google."]').waitFor()
  const mark = (status) => dictionary.locator(`[data-status="${status}"]`)
  const markedWord = (status) => ui.locator(`[data-word][data-status="${status}"]`)
  const originalBox = await word.boundingBox()
  await mark('learn').click()
  await markedWord('learn').waitFor()
  assert.equal(await word.evaluate((el) => getComputedStyle(el).color), 'rgb(255, 175, 99)')
  await mark('known').click()
  await markedWord('known').waitFor()
  assert.deepEqual(await word.boundingBox(), originalBox)
  await page.reload()
  await seek(4.5, 'Second')
  await markedWord('known').waitFor()
  await word.hover()
  assert.equal(await word.evaluate((el) => getComputedStyle(el).color), 'rgb(146, 255, 206)')
  await word.click()
  await mark('known').click()
  await ui.locator('[data-word]:not([data-status])').waitFor()
  assert.deepEqual(await calls(), [])
  console.log('PASS  local word colors, persistence, hover and clearing without API calls')

  await toggleTranslation()
  await dictionary.waitFor({ state: 'hidden' })
  await line.locator('a[href*="translate.google."]').waitFor()
  await toggleTranslation()
  await savePhrase()
  await waitForPhrase(4000, null)
  assert.deepEqual(await calls(), [])
  console.log('PASS  manual translation links and queued favorite without keys')

  await field('vault').click()
  await field('master').fill(fake.password)
  await field('deepl-key').fill(fake.deepl)
  await field('google-key').fill(fake.google)
  await field('save-keys').click()
  await field('lock').waitFor()
  await waitForPhrase(4000, 'deepl-fixture-Second.')
  const local = await worker.evaluate(async () => JSON.stringify(await chrome.storage.local.get(null)))
  for (const secret of Object.values(fake))
    assert.ok(!local.includes(secret), 'Plaintext secret stored locally')
  await toggleTranslation()
  await line.filter({ hasText: 'deepl-fixture-Second.' }).waitFor()
  await word.hover()
  await tooltip.filter({ hasText: 'deepl-fixture-' }).waitFor()
  const translated = await calls()
  await word.click()
  await dictionary.filter({ hasText: 'deepl-fixture-' }).waitFor()
  assert.deepEqual(await calls(), translated)
  console.log('PASS  DeepL saved phrase, line, tooltip and dictionary via the popup vault')

  await field('lock').click()
  await field('unlock').waitFor()
  await page.reload()
  await seek(4.5, 'Second')
  await word.hover()
  await tooltip.filter({ hasText: 'deepl-fixture-' }).waitFor()
  await seek(1.7, 'First')
  await savePhrase()
  await waitForPhrase(1000, null)
  assert.deepEqual(await calls(), translated)
  await field('master').fill('incorrect')
  await field('unlock').click()
  await popup.getByRole('alert').waitFor()
  await field('master').fill(fake.password)
  await field('unlock').click()
  await field('lock').waitFor()
  await waitForPhrase(1000, 'deepl-fixture-First\nline.')
  console.log('PASS  local cache while locked and queue recovery on unlock')

  await field('translator').selectOption('google')
  await field('dual').check()
  await line.filter({ hasText: 'google-fixture-' }).waitFor()
  assert.ok((await calls()).some((call) => call.provider === 'google'))
  await field('dual').uncheck()
  await line.waitFor({ state: 'hidden' })
  console.log('PASS  switching to Google and rendering dual subtitles')

  await field('translator').selectOption('deepl')
  await field('fallback').check()
  await field('clear-cache').click()
  await popup.locator('.vault [role=status]').waitFor()
  await worker.evaluate(() => {
    self.exhausted = true
  })
  const before = (await calls()).length
  await seek(4.5, 'Second')
  await word.hover()
  await tooltip.filter({ hasText: 'google-fixture-' }).waitFor()
  const requests = await calls()
  assert.deepEqual(
    requests.slice(before).map((c) => c.provider),
    ['deepl', 'google'],
  )
  assert.ok(requests.every((c) => c.authorized))
  console.log('PASS  DeepL 456 falls back to Google after clearing the cache')

  popup.once('dialog', (dialog) => dialog.accept())
  await field('reset').click()
  await field('reset').waitFor({ state: 'hidden' })
  await field('lock').waitFor({ state: 'hidden' })
  await waitForPhrase(4000, 'deepl-fixture-Second.')
  assert.deepEqual(errors, [])
  console.log('PASS  key reset preserves translated favorites')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
