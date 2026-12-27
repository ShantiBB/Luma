import 'fake-indexeddb/auto'
import { afterEach, expect, it, vi } from 'vitest'
import background from '../src/entrypoints/background'
import { parseMarkRequest } from '../src/library/marks'
import { createLibrary } from '../src/library/phrases'
import { isLibraryRequest } from '../src/library/requests'
import { defaults, type Settings } from '../src/library/settings'
import { siteForUrl, videoSite } from '../src/library/sites'
import { toolbarIcon } from '../src/ui/toolbar-icon'

const youtube = 'youtube.com/abcDEFG-_12'
const kino = 'kino.watch/item/view/test'
const cue = { startMs: 200, endMs: 500, text: 'Hello' }

afterEach(() => vi.unstubAllGlobals())

it('accepts only HTTPS desktop player origins, including before SPA navigation', () => {
  expect(siteForUrl('https://kino.watch/')).toBe('kino.watch')
  expect(siteForUrl('https://www.youtube.com/')).toBe('youtube.com')
  for (const url of [
    'https://www.youtube.com.example.org/',
    'https://www.youtube.com:444/',
    'https://m.youtube.com/',
    'http://www.youtube.com/',
    'blob:https://www.youtube.com/video',
    'invalid',
  ])
    expect(siteForUrl(url)).toBeUndefined()
})

it('accepts only kino.watch IDs that match the player pathname', () => {
  for (const id of [kino, 'kino.watch/test', 'kino.watch/item/a%20b%23c']) {
    expect(videoSite(id)).toBe('kino.watch')
  }
  for (const path of ['/', '/#x', '/video/', '/video?t=10', '/video#x', '/a/../b', '/a b']) {
    expect(videoSite('kino.watch' + path)).toBeUndefined()
  }
})

it('validates YouTube IDs and prevents cross-site phrase and example writes', () => {
  const phrase = { type: 'phrases:toggle', language: 'en', cue, videoId: youtube }
  const mark = { type: 'marks:set', language: 'en', word: 'hello', status: 'learn' }
  const example = { videoId: youtube, cue }
  expect(isLibraryRequest(phrase, 'youtube.com')).toBe(true)
  expect(parseMarkRequest({ ...mark, example }, 'youtube.com')).toMatchObject({ example })
  expect(isLibraryRequest(phrase, 'kino.watch')).toBe(false)
  expect(parseMarkRequest({ ...mark, example }, 'kino.watch')).toBeUndefined()
  for (const videoId of [
    kino,
    youtube.slice(0, -1),
    youtube + 'x',
    youtube + '?t=10',
    youtube.replace('_', '/'),
  ]) {
    expect(isLibraryRequest({ ...phrase, videoId }, 'youtube.com')).toBe(false)
    expect(parseMarkRequest({ ...mark, example: { cue, videoId } }, 'youtube.com')).toBeUndefined()
  }
})

it('keeps site switches independent for translations, queued phrases and toolbar icons', async () => {
  const options: Settings = {
    ...defaults,
    translator: 'chrome',
    wordTranslator: 'chrome',
    'kino.watch': false,
  }
  const onMessage = { addListener: vi.fn() }
  const onChanged = { addListener: vi.fn() }
  const unused = { addListener: vi.fn() }
  const setIcon = vi.fn(async () => {})
  const players = {}
  const sendMessage = vi.fn(async () => ({ text: 'Привет' }))
  vi.stubGlobal('chrome', {
    runtime: {
      id: 'luma',
      getURL: (file: string) => 'chrome-extension://luma/' + file,
      onMessage,
      onStartup: unused,
      onInstalled: unused,
    },
    action: { setIcon },
    tabs: { sendMessage },
    storage: {
      local: { onChanged, set: vi.fn(), get: async () => ({ ...options }) },
      session: { get: async () => players, set: async (data: object) => Object.assign(players, data) },
    },
    alarms: { onAlarm: unused, create: vi.fn(), clear: vi.fn() },
  })
  const library = createLibrary()
  await library.toggle(kino, 'en', { ...cue, text: 'Hi' })
  await library.toggle(youtube, 'en', cue)
  await library.setMark('en', 'hello', 'learn')
  background.main()
  const yt = { url: 'https://www.youtube.com/watch?v=abcDEFG-_12', tab: { id: 8 }, documentId: 'yt' }
  const kw = { url: 'https://kino.watch/item/view/test', tab: { id: 4 }, documentId: 'kw' }
  const send = (source: object, message: object) =>
    new Promise((reply) => {
      const handle = onMessage.addListener.mock.calls[0]![0]
      if (!handle(message, { id: 'luma', frameId: 0, ...source }, reply)) reply(undefined)
    })
  const translate = { type: 'luma:translate', input: { kind: 'line', language: 'en', text: 'Hello!' } }
  try {
    expect(await send(yt, { type: 'vault:status' })).toBeUndefined()
    expect(await send(yt, { type: 'phrases:list', videoId: kino })).toBeUndefined()
    expect(await send({ ...yt, frameId: 1 }, translate)).toBeUndefined()
    expect(await send(kw, translate)).toEqual({ error: 'disabled' })
    expect(await send(yt, translate)).toMatchObject({ text: 'Привет' })
    expect(sendMessage).toHaveBeenCalledWith(8, expect.anything(), { documentId: 'yt' })
    expect(await send(yt, { type: 'luma:site-icon', enabled: true })).toBe(true)
    expect(setIcon).toHaveBeenCalledWith({ tabId: 8, path: toolbarIcon(true) })
    await send(yt, { type: 'luma:local-ready' })
    await vi.waitFor(async () =>
      expect(await library.list(youtube)).toMatchObject([{ translation: 'Привет' }]),
    )
    await vi.waitFor(async () => expect(await library.pendingWords()).toEqual([]))
    expect(await library.pending()).toMatchObject([{ videoId: kino }])
    await send(kw, { type: 'luma:local-ready' })
    options['youtube.com'] = false
    options['kino.watch'] = true
    onChanged.addListener.mock.calls[0]![0]({
      'youtube.com': { newValue: false },
      'kino.watch': { newValue: true },
    })
    await vi.waitFor(async () => expect(await library.pending()).toEqual([]))
    expect(sendMessage).toHaveBeenLastCalledWith(4, expect.anything(), { documentId: 'kw' })
    expect(await send(yt, translate)).toEqual({ error: 'disabled' })
    expect(await send(kw, translate)).toMatchObject({ text: 'Привет', cached: true })
  } finally {
    library.close()
  }
})
