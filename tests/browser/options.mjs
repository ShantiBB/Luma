import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPhrase, waitForPopup } from './wait-for-popup.mjs'
import { playerStorage } from './player-storage.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const url = 'https://kino.watch/item/view/test/s1e1'
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const body = fixture + `<script>
  track.cues = [
    { startTime: 0, endTime: 3, text: 'First line.' },
    { startTime: 4, endTime: 6, text: 'Cache only.' },
    { startTime: 7, endTime: 9, text: 'Pending.' },
  ]
</script>`

async function inProfile(run) {
  const profile = await mkdtemp(resolve('.output/options-'))
  let context
  try {
    context = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      timezoneId: 'Asia/Tokyo',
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
      const local = self.fetch.bind(self)
      self.fetch = async (input, init) => {
        const request = new Request(input, init)
        if (request.url.startsWith(chrome.runtime.getURL(''))) return local(request)
        if (request.url !== 'https://api-free.deepl.com/v2/translate') throw Error('Unexpected request')
        const [text] = (await request.json()).text
        if (text === 'Pending.') return Response.json({}, { status: 503 })
        return Response.json({ translations: [{ text: 'ru-' + text }] })
      }
      await chrome.storage.local.set({ uiLanguage: 'en', quickTranslate: false })
    })
    const popup = await context.newPage()
    await popup.goto(new URL('/popup.html', worker.url()).href)
    const result = await run({ context, worker, popup })
    assert.deepEqual(errors, [])
    return result
  } finally {
    await context?.close()
    await rm(profile, { recursive: true, force: true, maxRetries: 3 })
  }
}

async function saveKey(popup, provider) {
  await popup.getByTestId('translator').selectOption(provider)
  await popup.getByTestId(provider + '-key').fill('options-fixture-' + provider)
  await popup.getByTestId('save-' + provider).click()
  await popup.getByTestId('masked-' + provider).waitFor()
}

async function openData(popup) {
  const [page] = await Promise.all([
    popup.context().waitForEvent('page'),
    popup.getByTestId('open-options').click(),
  ])
  await page.waitForURL(/\/options\.html(?:#.*)?$/)
  // Local date has already rolled over in Tokyo. Both time components need padding.
  await page.clock.setFixedTime(new Date('2026-12-27T18:04:59Z'))
  await page.getByTestId('nav-data').click()
  return page
}

async function stats(page, words, phrases, queue) {
  for (const [name, count] of Object.entries({ words, phrases, queue })) {
    await waitForPopup(
      page.getByTestId('stats-' + name),
      (el, value) => el.innerText.trim() === value,
      String(count),
    )
  }
}

async function exportData(page) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('export').click()])
  assert.equal(download.suggestedFilename(), 'luma-2026-12-28_03-04.json')
  const data = await readFile(await download.path(), 'utf8')
  assert.doesNotMatch(data, /options-fixture-|Cache only|translationRevision|jobId/)
  return JSON.parse(data)
}

const backup = await inProfile(async ({ context, worker, popup }) => {
  await saveKey(popup, 'deepl')
  const player = await context.newPage()
  await player.goto(url)
  const tab = await popup.evaluate(
    async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
  )
  const row = player.locator('luma-player .luma-row')
  await row.getByText('First', { exact: true }).click()
  const card = player.locator('[data-dictionary]')
  await card.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  await card.locator('[data-status="learn"]').click()
  await row.locator('[data-word][data-status="learn"]').waitFor()
  await player.keyboard.press('Escape')
  await row.hover()
  await row.locator('[data-star]').click()
  await waitForPhrase(popup, tab, 0, 'ru-First line.')
  await player.evaluate(() => {
    video.currentTime = 4.5
  })
  await row.filter({ hasText: 'Cache only.' }).hover()
  await row.locator('[data-translate]').click()
  await row.getByText('ru-Cache only.', { exact: true }).waitFor()
  await player.evaluate(() => {
    video.currentTime = 7.5
  })
  await row.filter({ hasText: 'Pending.' }).hover()
  await row.locator('[data-star]').click()
  await waitForPhrase(popup, tab, 7000, null)
  await worker.evaluate(() => chrome.storage.local.set({ enabled: false }))
  await playerStorage(worker, 'kino.watch').set({ subtitleFont: 'Georgia', subtitleSize: 41 })
  await playerStorage(worker, 'youtube.com').set({ subtitleFont: 'Arial', subtitleSize: 15 })
  const options = await openData(popup)
  await stats(options, 1, 2, 1)
  const file = await exportData(options)
  assert.equal(file.format, 'luma')
  assert.equal(file.version, 2)
  assert.equal(file.settings.profiles['kino.watch'].subtitleFont, 'Georgia')
  assert.equal(file.settings.profiles['youtube.com'].subtitleFont, 'Arial')
  assert.equal(file.settings.profiles['youtube.com'].quickTranslate, false)
  assert.ok(!('subtitleSize' in file.settings))
  console.log('PASS  export includes both profiles and uses local date, hour and minute in the filename')
  assert.equal(file.words[0].word, 'first')
  assert.equal(file.words[0].status, 'learn')
  assert.deepEqual(file.words[0].examples[0].cue, { startMs: 0, endMs: 3000, text: 'First line.' })
  assert.equal(file.phrases[0].translation, 'ru-First line.')
  assert.equal(file.phrases[1].translation, null)
  assert.equal(file.queue[0].startMs, 7000)
  assert.equal(file.settings.uiLanguage, 'en')
  console.log('PASS  export includes examples, stored translations and queued phrases, excludes keys and cache')

  const cachedSize = options.locator('.data-panel .sizes b').last()
  assert.ok(parseFloat(await cachedSize.innerText()) > 0)
  await options.getByTestId('clear-cache-only').click()
  await waitForPopup(cachedSize, (el) => parseFloat(el.innerText) === 0)
  assert.deepEqual(await exportData(options), file)
  console.log('PASS  clearing the translation cache preserves the collection, queue and settings')
  return file
})

await inProfile(async ({ popup, worker }) => {
  await saveKey(popup, 'google')
  await worker.evaluate(() => chrome.storage.local.set({ enabled: false, uiLanguage: 'ru' }))
  const options = await openData(popup)
  const field = (name) => options.getByTestId(name)
  const panel = options.locator('.data-panel')
  const status = panel.getByRole('status')
  const upload = (json) =>
    field('import-file').setInputFiles({
      name: 'luma.json',
      mimeType: 'application/json',
      buffer: Buffer.from(json),
    })
  const keys = () =>
    options.evaluate(async () => (await chrome.runtime.sendMessage({ type: 'vault:status' })).status)
  const language = () =>
    worker.evaluate(async () => (await chrome.storage.local.get('uiLanguage')).uiLanguage)
  await stats(options, 0, 0, 0)
  await upload(JSON.stringify(backup))
  assert.equal(await field('import-mode').inputValue(), 'merge')
  assert.equal(await field('import-settings').isChecked(), false)
  await field('import').click()
  await status.waitFor()
  await stats(options, 1, 2, 1)
  assert.equal(await language(), 'ru')
  assert.equal((await keys()).google, true)
  assert.equal((await keys()).deepl, false)
  const restored = await exportData(options)
  for (const profile of Object.values(restored.settings.profiles)) assert.equal(profile.subtitleSize, 25)
  for (const key of ['words', 'phrases', 'queue']) assert.deepEqual(restored[key], backup[key])
  console.log('PASS  restoring into an empty profile keeps local settings and keys by default')

  const extended = structuredClone(backup)
  extended.words.push({
    language: 'ru',
    word: 'дом',
    form: 'дом',
    translation: 'house',
    status: 'known',
    updatedAt: 123,
    examples: [],
  })
  await upload(JSON.stringify(extended))
  await field('import').click()
  await stats(options, 2, 2, 1)
  const merged = await exportData(options)
  assert.equal(merged.words.find((word) => word.word === 'first').examples.length, 1)
  await upload(JSON.stringify(backup))
  await field('import-mode').selectOption('replace')
  await field('import-settings').check()
  await field('import').click()
  await field('confirm-replace').waitFor()
  await stats(options, 2, 2, 1)
  assert.equal(await language(), 'ru')
  await field('confirm-replace').click()
  await stats(options, 1, 2, 1)
  assert.equal(await language(), 'en')
  assert.equal((await keys()).google, true)
  assert.equal((await keys()).deepl, false)
  assert.deepEqual(await exportData(options), backup)
  console.log('PASS  merge deduplicates examples and replacement confirms before restoring settings')

  await upload('{')
  await field('import').click()
  await panel.getByRole('alert').filter({ hasText: 'Invalid or damaged backup' }).waitFor()
  assert.deepEqual(await exportData(options), backup)
  // A structurally valid file with a missing queue reference must fail even
  // after confirmation, before the old contents or settings are replaced.
  await upload(JSON.stringify({ ...backup, settings: { ...backup.settings, uiLanguage: 'ru' }, queue: [] }))
  await field('import-mode').selectOption('replace')
  await field('import-settings').check()
  await field('import').click()
  await field('confirm-replace').click()
  await panel.getByRole('alert').filter({ hasText: 'Invalid or damaged backup' }).waitFor()
  assert.deepEqual(await exportData(options), backup)
  console.log('PASS  invalid JSON and broken queue references leave the collection and settings intact')

  const categories = ['words', 'phrases', 'cache', 'queue', 'settings', 'keys']
  await field('clear-data').click()
  for (const name of categories) {
    assert.equal(await field('clear-' + name).isChecked(), !['settings', 'keys'].includes(name))
  }
  await field('cancel-clear').click()
  assert.deepEqual(await exportData(options), backup)
  async function clearOnly(category) {
    await field('clear-data').click()
    for (const name of categories) await field('clear-' + name).setChecked(name === category)
    await field('confirm-clear').click()
    await field('confirm-clear').waitFor({ state: 'hidden' })
  }
  await clearOnly('queue')
  await stats(options, 1, 2, 0)
  const cancelled = await exportData(options)
  assert.equal(cancelled.phrases[1].cancelled, true)
  assert.deepEqual(cancelled.queue, [])
  await options.reload()
  await field('nav-data').click()
  await stats(options, 1, 2, 0)
  console.log('PASS  cancel preserves data, clearing only the queue survives reload without deleting entries')

  await field('clear-data').click()
  await field('confirm-clear').click()
  await stats(options, 0, 0, 0)
  assert.equal(await language(), 'en')
  assert.equal((await keys()).google, true)
  console.log('PASS  default cleanup clears the library while retaining preferences and API keys')

  const legacy = { format: 'luma', version: 1, words: [], phrases: [], queue: [],
    settings: { subtitleSize: 29, dualSubtitles: true } }
  await upload(JSON.stringify(legacy))
  await field('import-settings').check()
  await field('import').click()
  await playerStorage(worker, 'kino.watch').waitFor({ subtitleSize: 29, dualSubtitles: true })
  await playerStorage(worker, 'youtube.com').waitFor({ subtitleSize: 29, dualSubtitles: true })
  const imported = await exportData(options)
  assert.equal(imported.settings.profiles['kino.watch'].subtitleFont, 'Georgia')
  assert.equal(imported.settings.profiles['youtube.com'].subtitleFont, 'Arial')
  console.log('PASS  legacy imports apply shared fields to both sites and keep unspecified fields intact')

  await clearOnly('settings')
  assert.equal(await language(), 'auto')
  for (const profile of Object.values((await exportData(options)).settings.profiles)) {
    assert.equal(profile.subtitleSize, 25)
    assert.equal(profile.subtitleFont, 'Roboto')
    assert.equal(profile.dualSubtitles, false)
  }
  assert.equal((await keys()).google, true)
  await clearOnly('keys')
  assert.equal((await keys()).configured, false)
  console.log('PASS  resetting preferences keeps local keys until their category is explicitly cleared')
})
