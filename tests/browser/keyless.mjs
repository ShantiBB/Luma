import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { waitForPhrase as waitForSavedPhrase } from './wait-for-popup.mjs'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const dir = resolve('.output/chrome-mv3')
const fixture = await readFile(new URL('../fixtures/kino-watch.html', import.meta.url), 'utf8')
const url = 'https://kino.watch/item/view/test/s1e1'

// Runs in Luma's isolated world. The website and Playwright's own world must not supply this API.
function installTranslator(availability) {
  const trace = { checks: 0, translations: [], attempts: 0 }
  globalThis.keylessTrace = trace
  class Translator {
    static async availability() {
      trace.checks++
      return availability
    }

    static async create({ sourceLanguage, targetLanguage, signal }) {
      signal?.throwIfAborted()
      trace.attempts++
      if (availability === 'unavailable') throw new DOMException('Unavailable', 'NotSupportedError')
      if (availability === 'downloadable') {
        if (trace.attempts === 1) throw new DOMException('Click first', 'NotAllowedError')
        await new Promise((resolve) => {
          globalThis.finishDownload = resolve
        })
      }
      return Object.assign(new Translator(), { sourceLanguage, targetLanguage })
    }

    async translate(text, { signal } = {}) {
      signal?.throwIfAborted()
      if (this.destroyed) throw new DOMException('Destroyed', 'InvalidStateError')
      trace.translations.push([this.sourceLanguage, this.targetLanguage, text])
      return 'chrome-fixture-' + text
    }

    destroy() {
      this.destroyed = true
    }
  }
  Object.defineProperty(globalThis, 'Translator', { configurable: true, value: Translator })
}

function installSpeech() {
  const trace = (globalThis.speechTrace = [])
  // Keep the native utterance and its events, but allow fixture voices in the Web IDL setter.
  Object.defineProperty(SpeechSynthesisUtterance.prototype, 'voice', { writable: true })
  speechSynthesis.getVoices = () => [
    { lang: 'ru-RU', localService: false },
    { lang: 'en-US', localService: true },
    { lang: 'ru-RU', localService: true },
  ]
  speechSynthesis.speak = ({ text, voice }) => trace.push([text, voice.lang, voice.localService])
  speechSynthesis.cancel = () => trace.push('stop')
}

const profile = await mkdtemp(resolve('.output/keyless-'))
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

  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const extensionId = new URL(worker.url()).hostname
  await worker.evaluate(() => {
    self.requests = []
    // chrome.action.setIcon loads PNGs from this extension via the worker's fetch.
    const localFetch = self.fetch.bind(self)
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      if (
        request.url.startsWith(chrome.runtime.getURL('icon/')) ||
        request.url.startsWith(chrome.runtime.getURL('dictionaries/'))
      )
        return localFetch(request)
      const { origin, pathname, searchParams } = new URL(request.url)
      if (
        origin === 'https://freedictionaryapi.com' &&
        pathname === '/api/v1/entries/en/first' &&
        searchParams.get('translations') === 'true'
      ) {
        self.requests.push('freeDictionary')
        return Response.json({
          entries: [
            {
              senses: [
                {
                  translations: ['пе́рвый', 'сначала', 'впервые', 'сперва'].map((word) => ({
                    word,
                    language: { code: 'ru' },
                  })),
                },
              ],
            },
          ],
        })
      }
      if (origin + pathname !== 'https://api.mymemory.translated.net/get' || request.method !== 'GET') {
        self.requests.push('unexpected')
        throw new Error('Unmocked network request')
      }
      self.requests.push(Object.fromEntries(searchParams))
      return Response.json({
        responseStatus: 200,
        responseData: { translatedText: 'memory-fixture-' + searchParams.get('q') },
      })
    }
  })
  const requests = () => worker.evaluate(() => self.requests)
  const page = await context.newPage()
  const ui = page.locator('luma-player')
  const word = ui.locator('[data-word]').first()
  const dictionary = ui.locator('[data-dictionary]')
  const tooltip = ui.locator('[data-tooltip]')
  const line = ui.locator('[data-translation]')
  const cdp = await context.newCDPSession(page)
  let contextId
  cdp.on('Runtime.executionContextCreated', ({ context }) => {
    if (
      context.auxData?.type === 'isolated' &&
      context.origin.startsWith('chrome-extension://' + extensionId)
    ) {
      contextId = context.id
    }
  })
  await cdp.send('Runtime.enable')
  async function isolated(expression) {
    assert.ok(contextId, 'Luma isolated world not found')
    const reply = await cdp.send('Runtime.evaluate', { contextId, expression, returnByValue: true })
    assert.ok(!reply.exceptionDetails, reply.exceptionDetails?.exception?.description)
    return reply.result.value
  }
  async function openPlayer(availability) {
    contextId = undefined
    await page.mouse.move(5, 5)
    await page.goto(url)
    await ui.waitFor({ state: 'attached' })
    assert.equal(await isolated('chrome.runtime.id'), extensionId)
    await isolated(`(${installTranslator})(${JSON.stringify(availability)})`)
  }
  async function seek(seconds, token) {
    await page.mouse.move(5, 5)
    await page.locator('#player video').evaluate((video, time) => {
      video.currentTime = time
    }, seconds)
    await word.filter({ hasText: token }).waitFor()
  }
  async function savePhrase() {
    await ui.locator('[data-current]').hover()
    await ui.locator('[data-star][aria-pressed=false]').click()
    await ui.locator('[data-star][aria-pressed=true]').waitFor()
  }

  await openPlayer('unavailable')
  const popup = await context.newPage()
  await popup.goto(new URL('/popup.html', worker.url()).href)
  const myMemory = popup.getByTestId('fallback')
  const translator = popup.getByTestId('translator')
  await popup.waitForFunction(
    () => document.querySelector('[data-testid="translator"]')?.value === 'chrome',
  )
  assert.equal(await translator.locator('option[data-tier="free"]').count(), 2)
  assert.equal(await translator.locator('option[data-tier="api"]').count(), 3)
  assert.equal(await popup.locator('.provider-key').count(), 0)
  await page.bringToFront()
  const tab = await popup.evaluate(
    async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id,
  )
  const waitForPhrase = waitForSavedPhrase.bind(null, popup, tab)
  assert.equal(await myMemory.isChecked(), false)
  const words = popup.getByTestId('word-translator')
  assert.equal(await words.inputValue(), 'inherit')
  await seek(4.5, 'Second')
  await word.click()
  await dictionary.getByRole('link', { name: 'OpenRussian', exact: true }).waitFor()
  assert.equal(await isolated('keylessTrace.checks'), 0)
  assert.deepEqual(await requests(), [])
  console.log('PASS  default words use OpenRussian before Chrome or network services')

  await words.selectOption('chrome')
  await dictionary.locator('a[href*="translate.google."]').waitFor()
  assert.ok((await isolated('keylessTrace.checks')) > 0)
  await savePhrase()
  await waitForPhrase(4000, null)
  assert.deepEqual(await requests(), [])
  console.log('PASS  unavailable Chrome keeps words and queued phrases private by default')

  await myMemory.check()
  await popup.getByTestId('fallback-translator').selectOption('mymemory')
  assert.equal(await popup.locator('.provider-key').count(), 0)
  await waitForPhrase(4000, 'memory-fixture-Second.')
  await word.click()
  await dictionary.locator('a[href*="translate.google."]').waitFor()
  await page.keyboard.press('Escape')
  const expectedRequests = [{ q: 'Second.', langpair: 'en|ru' }]
  assert.deepEqual(await requests(), expectedRequests)
  await page.mouse.move(5, 5)
  await myMemory.uncheck()
  await seek(1.7, 'First')
  await word.click()
  await dictionary.locator('a[href*="translate.google."]').waitFor()
  assert.deepEqual(await requests(), expectedRequests)
  console.log('PASS  MyMemory opt-in drains the queue without receiving individual words')

  async function readFirstCue() {
    await seek(1.7, 'First')
    await word.hover()
    await tooltip.filter({ hasText: 'chrome-fixture-First' }).waitFor()
    await word.click()
    await dictionary.filter({ hasText: 'chrome-fixture-First' }).waitFor()
    await ui.locator('[data-current]').hover()
    await ui.locator('[data-translate]').click()
    await line.filter({ hasText: 'chrome-fixture-First\nline.' }).waitFor()
  }
  await openPlayer('available')
  await readFirstCue()
  await savePhrase()
  await waitForPhrase(1000, 'chrome-fixture-First\nline.')
  assert.deepEqual(await isolated('keylessTrace.translations'), [
    ['en', 'ru', 'First'],
    ['en', 'ru', 'First\nline.'],
  ])
  assert.deepEqual(await requests(), expectedRequests)
  console.log('PASS  local Chrome translates a word, a multiline cue and the saved favorite without keys')

  await openPlayer('available')
  await isolated(`(${installSpeech})()`)
  await readFirstCue()
  assert.deepEqual(await isolated('speechTrace'), [])
  const speakLine = line.locator('[data-speak="translation"]')
  await speakLine.click()
  await speakLine.click()
  assert.deepEqual(await isolated('speechTrace.splice(0)'), [
    ['chrome-fixture-First\nline.', 'ru-RU', true],
    'stop',
  ])
  await word.click()
  await dictionary.locator('[data-speak="word"]').click()
  await dictionary.locator('[data-speak="translation"]').click()
  await page.keyboard.press('Escape')
  await dictionary.waitFor({ state: 'detached' })
  assert.deepEqual(await isolated('speechTrace'), [
    ['First', 'en-US', true],
    'stop',
    ['chrome-fixture-First', 'ru-RU', true],
    'stop',
  ])
  assert.equal(await page.locator('#player video').evaluate((video) => video.paused), true)
  console.log('PASS  local speech reads only on click, stops on repeat, switch or close and respects pause')
  assert.deepEqual(await isolated('keylessTrace.translations'), [])
  assert.deepEqual(await requests(), expectedRequests)
  console.log('PASS  cached local translations survive navigation without another model or network call')

  await myMemory.check()
  await page.evaluate(() => {
    player.textTracks.selected = Object.assign(new EventTarget(), {
      language: 'rus',
      mode: 'showing',
      cues: [{ startTime: 7, endTime: 9, text: 'Другой пример.' }],
    })
    player.textTracks.dispatchEvent(new Event('change'))
  })
  await seek(7.5, 'Другой')
  await savePhrase()
  await waitForPhrase(7000, 'chrome-fixture-Другой пример.')
  assert.deepEqual(await isolated('keylessTrace.translations'), [['ru', 'en', 'Другой пример.']])
  assert.deepEqual(await requests(), expectedRequests)
  assert.deepEqual(errors, [])
  console.log('PASS  an uncached Russian favorite uses Chrome before the enabled MyMemory fallback')

  await openPlayer('downloadable')
  await seek(4.5, 'Second')
  await word.hover()
  await tooltip.filter({ hasText: /Click a word|Нажмите на слово/ }).waitFor()
  await word.click()
  await dictionary.filter({ hasText: /language pack|языковой пакет/ }).waitFor()
  await isolated('finishDownload()')
  await dictionary.filter({ hasText: 'chrome-fixture-Second' }).waitFor()
  assert.equal(await isolated('keylessTrace.attempts'), 2)
  assert.deepEqual(await requests(), expectedRequests)
  assert.deepEqual(errors, [])
  console.log('PASS  a click starts the local language pack and refreshes the open card without MyMemory')
  await myMemory.uncheck()
  await translator.selectOption('mymemory')
  assert.equal(await popup.locator('.provider-key').count(), 0)
  await seek(1.7, 'First')
  await word.hover()
  await tooltip.filter({ hasText: 'chrome-fixture-First' }).waitFor()
  assert.deepEqual(await requests(), expectedRequests)
  assert.equal(await words.inputValue(), 'chrome')
  assert.equal(await words.locator('option[value="mymemory"]').count(), 0)
  await popup.evaluate(() => chrome.storage.local.set({ wordTranslator: 'mymemory' }))
  await popup.waitForFunction(
    () => document.querySelector('[data-testid="word-translator"]').value === 'chrome',
  )
  await word.click()
  await dictionary.locator('.luma-more').click()
  await dictionary.getByText('впервые').waitFor()
  await page.keyboard.press('Escape')
  await page.mouse.move(5, 5)
  await words.selectOption('freeDictionary')
  await popup.reload()
  await words.waitFor()
  assert.equal(await words.inputValue(), 'freeDictionary')
  assert.equal(await popup.locator('.provider-key').count(), 0)
  assert.equal(await translator.inputValue(), 'mymemory')
  await page.bringToFront()
  await word.hover()
  const rows = tooltip.locator('.luma-short > div')
  await rows.nth(2).waitFor()
  assert.deepEqual(await rows.allTextContents(), ['первый', 'сначала', 'впервые'])
  await word.click()
  await dictionary.getByText('сперва').waitFor()
  assert.equal(await dictionary.locator('.luma-senses li').count(), 4)
  assert.equal(await words.locator('option[value="dictionaryDev"]').count(), 0)
  await popup.evaluate(() => chrome.storage.local.set({ wordTranslator: 'dictionaryDev' }))
  await popup.waitForFunction(
    () => document.querySelector('[data-testid="word-translator"]').value === 'freedict',
  )
  await dictionary.getByRole('link', { name: 'FreeDict', exact: true }).waitFor()
  assert.equal(await translator.inputValue(), 'mymemory')
  for (const [id, title] of [
    ['freedict', 'FreeDict'],
    ['openRussian', 'OpenRussian'],
  ]) {
    await words.selectOption(id)
    await dictionary.getByRole('link', { name: title, exact: true }).waitFor()
    assert.match(await dictionary.locator('.luma-senses').innerText(), /первый/i)
  }
  assert.deepEqual((await requests()).slice(expectedRequests.length), ['freeDictionary'])
  assert.deepEqual(errors, [])
  console.log('PASS  multiple meanings, dictionary cache, and independent word selection')
} finally {
  await context?.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 3 })
}
