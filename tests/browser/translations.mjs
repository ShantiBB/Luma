import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPhrase as waitForSavedPhrase, waitForPopup } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'
const fake = {
  deepl: 'offline-deepl:fx',
  google: 'offline-google',
  yandex: 'offline-yandex',
}
const yandexRequest = (text, source = 'en') => ({
  provider: 'yandex',
  authorized: true,
  hasFolderId: false,
  texts: [text],
  source,
  target: source === 'en' ? 'ru' : 'en',
})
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

  // MV3 worker fetches are separate from page routes. Only packaged assets may use native fetch.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  assert.ok(worker.url().startsWith('chrome-extension://'))
  await worker.evaluate(
    ({ deepl, google, yandex }) => {
      self.calls = []
      self.exhausted = null
      const localFetch = self.fetch.bind(self)
      self.fetch = async (input, init) => {
        const request = new Request(input, init)
        if (
          request.url.startsWith(chrome.runtime.getURL('icon/')) ||
          request.url.startsWith(chrome.runtime.getURL('dictionaries/'))
        )
          return localFetch(request)
        const isDeepL = request.url === 'https://api-free.deepl.com/v2/translate'
        const isGoogle = request.url === 'https://translation.googleapis.com/language/translate/v2'
        const isYandex = request.url === 'https://translate.api.cloud.yandex.net/translate/v2/translate'
        if ((!isDeepL && !isGoogle && !isYandex) || request.method !== 'POST') {
          self.calls.push({ provider: 'unexpected' })
          throw new Error('Unmocked network request')
        }
        const body = await request.json()
        if (isYandex) {
          const authorized = request.headers.get('authorization') === 'Api-Key ' + yandex
          self.calls.push({
            provider: 'yandex',
            authorized,
            hasFolderId: 'folderId' in body,
            texts: body.texts,
            source: body.sourceLanguageCode,
            target: body.targetLanguageCode,
          })
          if (!authorized || self.exhausted === 'yandex') return Response.json({}, { status: 403 })
          return Response.json({ translations: [{ text: 'yandex-fixture-' + body.texts[0] }] })
        }
        const authorized = isDeepL
          ? request.headers.get('authorization') === 'DeepL-Auth-Key ' + deepl
          : request.headers.get('x-goog-api-key') === google
        const text = isDeepL ? body.text[0] : body.q
        const provider = isDeepL ? 'deepl' : 'google'
        self.calls.push({ provider, text, authorized })
        if (!authorized) return Response.json({}, { status: 403 })
        if (provider === self.exhausted)
          return Response.json({}, { status: isDeepL ? 456 : 429, headers: { 'Retry-After': '1' } })
        const translated = provider + '-fixture-' + text
        return Response.json(
          isDeepL
            ? { translations: [{ text: translated }] }
            : { data: { translations: [{ translatedText: translated }] } },
        )
      }
    },
    fake,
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
  async function saveKey(provider, value = fake[provider]) {
    const primary = await field('translator').inputValue()
    const input = field(provider + '-key')
    await input.fill(value)
    await field('save-' + provider).click()
    await field('masked-' + provider).waitFor()
    assert.equal(await input.isVisible(), false)
    assert.equal(await field('translator').inputValue(), primary)
    const stored = await worker.evaluate(async () =>
      JSON.stringify([await chrome.storage.local.get(null), await chrome.storage.session.get(null)]),
    )
    assert.ok(!stored.includes(value), 'Plaintext key stored in chrome.storage')
  }
  async function removeKey(provider) {
    await field('edit-' + provider).click()
    popup.once('dialog', (dialog) => dialog.accept())
    await field('remove-' + provider).click()
    await field('remove-' + provider).waitFor({ state: 'hidden' })
    await field(provider + '-key').waitFor()
  }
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
  const waitForPhrase = waitForSavedPhrase.bind(null, popup, tab)

  await field('word-translator').selectOption('chrome')
  await seek(4.5, 'Second')
  await word.click()
  await dictionary.locator('a[href*="deepl.com"]').waitFor()
  await dictionary.locator('a[href*="translate.google."]').waitFor()
  await dictionary.locator('a[href^="https://translate.yandex.ru/"]').waitFor()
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
  const confirm = dictionary.locator('[data-confirm-word]')
  await confirm.waitFor()
  assert.match(await confirm.innerText(), /Second[\s\S]*1/i)
  // Another player resumes the word queue. Its progress must not dismiss the prompt.
  const other = await context.newPage()
  await other.goto(url)
  await other.evaluate(() => {
    track.cues = [{ startTime: 0, endTime: 3, text: 'Second chance.' }]
    track.dispatchEvent(new Event('cue-change'))
  })
  await other.locator('[data-word][data-status="known"]').click()
  await confirm.locator('[data-cancel]').click()
  await markedWord('known').waitFor()
  await mark('known').click()
  await confirm.waitFor()
  // A new example requires a fresh confirmation. A status change cancels it altogether.
  await other.locator('[data-save-example]').click()
  await other.locator('[data-save-example]:disabled').waitFor()
  await confirm.locator('[data-remove]').click()
  await confirm.filter({ hasText: /Second[\s\S]*2/i }).waitFor()
  await other.locator('[data-dictionary] [data-status="learn"]').click()
  await markedWord('learn').waitFor()
  await confirm.waitFor({ state: 'detached' })
  await other.close()
  await page.bringToFront()
  await mark('learn').click()
  await confirm.locator('[data-remove]').click()
  await ui.locator('[data-word]:not([data-status])').waitFor()
  assert.deepEqual(await calls(), [])
  console.log('PASS  word colors, persistence and up-to-date deletion prompts across tabs without API calls')

  await toggleTranslation()
  await dictionary.waitFor({ state: 'hidden' })
  await line.locator('a[href*="translate.google."]').waitFor()
  await line.locator('a[href^="https://translate.yandex.ru/"]').waitFor()
  await toggleTranslation()
  await savePhrase()
  await waitForPhrase(4000, null)
  assert.deepEqual(await calls(), [])
  console.log('PASS  manual translation links and queued favorite without keys')

  await field('translator').selectOption('deepl')
  await saveKey('deepl')
  await waitForPhrase(4000, 'deepl-fixture-Second.')
  await toggleTranslation()
  await line.filter({ hasText: 'deepl-fixture-Second.' }).waitFor()
  await field('word-translator').selectOption('deepl')
  await word.hover()
  await tooltip.filter({ hasText: 'deepl-fixture-' }).waitFor()
  const translated = await calls()
  await word.click()
  await dictionary.filter({ hasText: 'deepl-fixture-' }).waitFor()
  assert.deepEqual(await calls(), translated)
  console.log('PASS  saving the DeepL key translates a queued favorite, line, tooltip and dictionary')

  await page.reload()
  await seek(4.5, 'Second')
  await word.hover()
  await tooltip.filter({ hasText: 'deepl-fixture-' }).waitFor()
  await seek(1.7, 'First')
  await field('fallback').check()
  await field('fallback-translator').selectOption('google')
  await saveKey('google')
  await field('fallback').uncheck()
  await removeKey('deepl')
  await savePhrase()
  await waitForPhrase(1000, null)
  assert.deepEqual(await calls(), translated)
  await saveKey('deepl')
  await waitForPhrase(1000, 'deepl-fixture-First\nline.')
  console.log('PASS  local cache after reload and queue recovery after restoring a missing primary key')

  await field('translator').selectOption('google')
  await page.bringToFront()
  await ui.locator('[data-panel-open]').click()
  const panel = ui.locator('.luma-panel')
  await panel.locator('header button[aria-pressed]').click()
  const dual = panel.locator('.panel-settings').getByTestId('dual')
  await dual.click()
  await line.filter({ hasText: 'google-fixture-' }).waitFor()
  assert.ok((await calls()).some((call) => call.provider === 'google'))
  await dual.click()
  await line.waitFor({ state: 'hidden' })
  await panel.locator('[data-panel-close]').click()
  await panel.waitFor({ state: 'hidden' })
  console.log('PASS  selecting Google in the popup and toggling dual subtitles in the sidebar')

  async function checkYandexKey(authorized) {
    const offset = (await calls()).length
    const testYandex = popup.locator('[data-testid="test-yandex"]:enabled')
    await testYandex.click()
    await testYandex.waitFor()
    await field('key-yandex').getByRole(authorized ? 'status' : 'alert').waitFor()
    assert.deepEqual((await calls()).slice(offset), [{ ...yandexRequest('hello'), authorized }])
  }
  // The explicit check uses the fallback key even while the primary is Google.
  await field('fallback').check()
  await field('fallback-translator').selectOption('yandex')
  await saveKey('yandex', 'offline-incorrect')
  await checkYandexKey(false)
  await field('edit-yandex').click()
  assert.equal(await field('yandex-key').inputValue(), '')
  await saveKey('yandex')
  await checkYandexKey(true)
  await checkYandexKey(true)
  console.log('PASS  Yandex denial, key replacement and uncached checks without calling Google')

  await field('translator').selectOption('deepl')
  await field('fallback-translator').selectOption('google')
  await field('clear-cache').click()
  await field('cache-status').waitFor()
  await worker.evaluate(() => {
    self.exhausted = 'deepl'
  })
  const before = (await calls()).length
  await seek(4.5, 'Second')
  await toggleTranslation()
  await line.filter({ hasText: 'google-fixture-' }).waitFor()
  const quota = ui.locator('[data-notice="quotaBackup"][role="status"]')
  await quota.filter({ hasText: 'Google Translate' }).waitFor()
  const rect = await quota.boundingBox()
  const frame = await ui.boundingBox()
  assert.ok(rect.y - frame.y < 24 && frame.x + frame.width - rect.x - rect.width < 24)
  await toggleTranslation()
  await line.waitFor({ state: 'hidden' })
  const requests = await calls()
  assert.deepEqual(
    requests.slice(before).map((c) => c.provider),
    ['deepl', 'google'],
  )
  assert.ok(requests.slice(before).every((c) => c.authorized))
  console.log('PASS  DeepL 456 falls back to Google after clearing the cache')

  await quota.waitFor({ state: 'detached' })
  await worker.evaluate(() => { self.exhausted = null })
  await seek(1.7, 'First')
  await toggleTranslation()
  await line.filter({ hasText: 'deepl-fixture-First' }).waitFor()
  const restored = ui.locator('[data-notice="restored"]')
  await restored.filter({ hasText: 'DeepL' }).waitFor()
  await toggleTranslation()
  await line.waitFor({ state: 'hidden' })
  const notifications = field('info-notifications')
  assert.equal(await notifications.isChecked(), true)
  await notifications.uncheck()
  await restored.waitFor({ state: 'detached' })
  console.log('PASS  the top-right quota notice expires and the primary recovers on a live response')

  await field('translator').selectOption('google')
  await field('fallback-translator').selectOption('yandex')
  await worker.evaluate(() => {
    self.exhausted = 'google'
  })
  const beforeFallback = (await calls()).length
  await toggleTranslation()
  await line.filter({ hasText: 'yandex-fixture-First' }).waitFor()
  assert.equal(await ui.locator('[data-notice="backup"]').count(), 0)
  assert.deepEqual((await calls()).slice(beforeFallback), [
    { provider: 'google', authorized: true, text: 'First\nline.' },
    yandexRequest('First\nline.'),
  ])
  await toggleTranslation()
  await line.waitFor({ state: 'hidden' })
  await page.mouse.move(5, 5)
  console.log('PASS  Google 429 falls back to the selected Yandex translator')

  await field('fallback').uncheck()
  await removeKey('google')
  await field('translator').selectOption('deepl')
  await removeKey('deepl')
  await field('translator').selectOption('yandex')
  await field('masked-yandex').waitFor()
  assert.equal(await field('fallback').isChecked(), false)
  await waitForPhrase(4000, 'deepl-fixture-Second.')
  assert.deepEqual(errors, [])
  console.log('PASS  deleting Google and DeepL preserves Yandex and translated favorites')

  async function checkYandexCue(token, phrase) {
    await word.filter({ hasText: token }).waitFor()
    await word.hover()
    await tooltip.filter({ hasText: 'yandex-fixture-' + token }).waitFor()
    await word.click()
    await dictionary.filter({ hasText: 'yandex-fixture-' + token }).waitFor()
    await dictionary
      .locator('small')
      .filter({ hasText: /Яндекс|Yandex/ })
      .waitFor()
    await toggleTranslation()
    await line.filter({ hasText: 'yandex-fixture-' + phrase }).waitFor()
    await page.mouse.move(5, 5)
  }
  async function checkYandexTracks() {
    await seek(4.5, 'Second')
    await checkYandexCue('Second', 'Second.')
    await page.evaluate(() => {
      player.textTracks.selected = Object.assign(new EventTarget(), {
        language: 'rus',
        mode: 'showing',
        cues: [{ startTime: 4, endTime: 6, text: 'Другой пример.' }],
      })
      player.textTracks.dispatchEvent(new Event('change'))
    })
    await checkYandexCue('Другой', 'Другой пример.')
  }
  await field('word-translator').selectOption('yandex')
  const beforeYandex = (await calls()).length
  await checkYandexTracks()
  const liveCalls = await calls()
  assert.deepEqual(liveCalls.slice(beforeYandex), [
    yandexRequest('Second'),
    yandexRequest('Second.'),
    yandexRequest('Другой', 'ru'),
    yandexRequest('Другой пример.', 'ru'),
  ])
  await page.reload()
  await checkYandexTracks()
  assert.deepEqual(await calls(), liveCalls)
  assert.deepEqual(errors, [])
  console.log('PASS  Yandex alone translates both directions and caches words and phrases across reloads')

  await page.evaluate(() => {
    player.textTracks.selected = Object.assign(new EventTarget(), {
      language: 'eng',
      mode: 'showing',
      cues: [{ startTime: 7, endTime: 9, text: 'Ready now.' }],
    })
    player.textTracks.dispatchEvent(new Event('change'))
  })
  await seek(7.5, 'Ready')
  await worker.evaluate(() => {
    self.exhausted = 'yandex'
  })
  await savePhrase()
  await waitForPopup(popup, async () => {
    const key = 'luma.retry.yandex'
    return (await chrome.storage.session.get(key))[key]?.error === 'denied'
  })
  await waitForPhrase(7000, null)
  await worker.evaluate(() => {
    self.exhausted = null
  })
  await field('test-yandex').click()
  await field('key-yandex').getByRole('status').waitFor()
  await waitForPhrase(7000, 'yandex-fixture-Ready now.')
  assert.deepEqual((await calls()).slice(liveCalls.length), [
    yandexRequest('Ready now.'),
    yandexRequest('hello'),
    yandexRequest('Ready now.'),
  ])
  assert.deepEqual(errors, [])
  console.log('PASS  a successful Yandex access check resumes saved phrases after a permission denial')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
