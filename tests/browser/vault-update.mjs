import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= '0'
const { chromium } = await import('playwright')
const temp = await mkdtemp(resolve('.output/update-'))
const dir = resolve(temp, 'extension')
const manifestFile = resolve(dir, 'manifest.json')
let context

async function launch() {
  context = await chromium.launchPersistentContext(resolve(temp, 'profile'), {
    channel: 'chromium',
    headless: true,
    locale: 'ru-RU',
    args: [
      `--disable-extensions-except=${dir}`,
      `--load-extension=${dir}`,
      '--host-resolver-rules=MAP * ~NOTFOUND',
      '--no-proxy-server',
      '--disable-background-networking',
    ],
  })
  context.setDefaultTimeout(5000)
}

const key = crypto.randomUUID()
async function openPopup(url) {
  const page = await context.newPage()
  await page.goto(url)
  await page.getByTestId('translator').waitFor()
  assert.equal(await page.getByTestId('vault').count(), 0)
  assert.equal(await page.getByTestId('master').count(), 0)
  return page
}

async function checkSavedKey(url) {
  const page = await openPopup(url)
  const mask = page.getByTestId('masked-yandex')
  await mask.waitFor()
  assert.equal(await page.getByTestId('translator').inputValue(), 'yandex')
  assert.match(await mask.textContent(), /^•+$/)
  assert.equal(await page.locator('input[type="password"]').count(), 0)
  assert.equal((await page.content()).includes(key), false)
  const reply = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'vault:status' }))
  assert.deepEqual(reply, {
    status: { configured: true, google: false, deepl: false, yandex: true, microsoft: false },
  })
  // A masked value alone doesn't prove the worker can still use the key.
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  await worker.evaluate((expected) => {
    self.fetch = async (input, init) => {
      const request = new Request(input, init)
      const authorized =
        request.url === 'https://translate.api.cloud.yandex.net/translate/v2/translate' &&
        request.headers.get('authorization') === 'Api-Key ' + expected
      return authorized
        ? Response.json({ translations: [{ text: 'fixture' }] })
        : Response.json({}, { status: 403 })
    }
  }, key)
  await page.getByTestId('test-yandex').click()
  await page.getByTestId('key-yandex').getByRole('status').waitFor()
  return page
}

try {
  // Keep the unpacked extension path (and therefore the extension ID) stable across versions.
  await cp(resolve('.output/chrome-mv3'), dir, { recursive: true })
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8'))
  assert.ok(!manifest.host_permissions.includes('https://api.dictionaryapi.dev/*'))
  await launch()
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'))
  const url = new URL('/popup.html', worker.url()).href
  const before = await openPopup(url)
  const control = (id) => before.getByTestId(id)
  await control('translator').selectOption('yandex')
  await control('yandex-key').fill(key)
  await control('yandex-key').press('Enter')
  await control('masked-yandex').waitFor()
  for (const free of ['mymemory', 'chrome']) {
    await control('translator').selectOption(free)
    await before.reload()
    await before.waitForFunction(
      (name) => document.querySelector('[data-testid="translator"]')?.value === name,
      free,
    )
    assert.equal(await before.locator('.provider-key').count(), 0)
  }
  await control('translator').selectOption('yandex')
  await control('masked-yandex').waitFor()
  await control('edit-yandex').click()
  assert.equal(await control('yandex-key').inputValue(), '')
  await control('yandex-key').fill('   ')
  await control('save-yandex').click()
  await control('key-yandex').getByRole('alert').waitFor()
  await control('yandex-key').press('Escape')
  await control('masked-yandex').waitFor()
  await control('edit-yandex').click()
  assert.equal(await control('yandex-key').inputValue(), '')
  await control('yandex-key').fill('unsaved')
  await control('cancel-yandex').click()
  await control('masked-yandex').waitFor()
  await control('fallback').check()
  await control('fallback-translator').selectOption('google')
  await control('google-key').fill('unsaved')
  await control('translator').selectOption('google')
  assert.equal(await control('google-key').inputValue(), '')
  assert.equal(await control('fallback-translator').inputValue(), 'yandex')
  await control('masked-yandex').waitFor()
  await control('translator').selectOption('yandex')
  await control('fallback').uncheck()
  await control('google-key').waitFor({ state: 'detached' })
  await before.evaluate(() => chrome.storage.local.set({ wordTranslator: 'dictionaryDev' }))
  await before.close()
  console.log('PASS  cancelled edits and switching primary and fallback do not transfer drafts')

  const version = manifest.version + '.1'
  await writeFile(manifestFile, JSON.stringify({ ...manifest, version }))
  const extensions = await context.newPage()
  await extensions.goto('chrome://extensions')
  await extensions.evaluate(() =>
    chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }),
  )
  const stopped = worker.waitForEvent('close', { timeout: 5000 })
  await worker.evaluate(() => chrome.runtime.reload())
  await stopped
  await extensions.waitForFunction(
    async ([id, version]) => {
      const list = await chrome.developerPrivate.getExtensionsInfo({})
      return list.some((ext) => ext.id === id && ext.state === 'ENABLED' && ext.version === version)
    },
    [new URL(url).hostname, version],
  )
  const after = await checkSavedKey(url)
  assert.equal(await after.evaluate(() => chrome.runtime.getManifest().version), version)
  assert.equal(await after.getByTestId('word-translator').inputValue(), 'freedict')
  assert.equal(
    await after.evaluate(async () => (await chrome.storage.local.get('wordTranslator')).wordTranslator),
    'freedict',
  )
  await after.evaluate(() => chrome.storage.local.set({ wordTranslator: 'mymemory' }))
  console.log('PASS  extension update keeps the masked key active without unlocking')

  await context.close()
  await launch()
  const restarted = await checkSavedKey(url)
  assert.equal(await restarted.getByTestId('word-translator').inputValue(), 'chrome')
  assert.equal(
    await restarted.evaluate(async () => (await chrome.storage.local.get('wordTranslator')).wordTranslator),
    'chrome',
  )
  console.log(
    'PASS  legacy word sources migrate on extension update and browser startup without changing the phrase translator',
  )
  await restarted.getByTestId('edit-yandex').click()
  restarted.once('dialog', (dialog) => dialog.accept())
  await restarted.getByTestId('remove-yandex').click()
  await restarted.waitForFunction(
    () => document.querySelector('[data-testid="translator"]').value === 'chrome',
  )
  assert.equal(await restarted.locator('.provider-key').count(), 0)
  console.log(
    'PASS  browser restart keeps the key active and removing the last key restores Chrome Translator',
  )
} finally {
  await context?.close()
  await rm(temp, { recursive: true, force: true, maxRetries: 3 })
}
