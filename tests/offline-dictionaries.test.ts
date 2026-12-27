import 'fake-indexeddb/auto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createLibrary } from '../src/library/phrases'
import { defaults } from '../src/library/settings'
import { direction } from '../src/translation/model'
import { offlineEntry } from '../src/translation/offline'
import { createTranslator } from '../src/translation/translator'
import { usePackagedDictionaries } from './fixtures/dictionaries'

beforeEach(usePackagedDictionaries)
afterEach(() => vi.unstubAllGlobals())

function packagedLookup(provider: 'freedict' | 'openRussian') {
  return async (word: string) => {
    const pair = direction(/[а-яё]/i.test(word) ? 'ru' : 'en')!
    const reply = await offlineEntry(provider, word, pair)
    return 'entry' in reply ? reply.entry.meanings : []
  }
}

it('resolves default words in OpenRussian then FreeDict without loading keys or calling translators', async () => {
  const library = createLibrary(crypto.randomUUID())
  const vault = { status: vi.fn(), get: vi.fn() }
  const http = vi.fn<typeof fetch>()
  const local = vi.fn()
  const engine = createTranslator(library, vault, http)
  const word = { kind: 'word', language: 'eng', text: 'First' } as const
  expect(await engine.translate(word, defaults, local)).toMatchObject({
    provider: 'openRussian',
    text: 'первый',
  })
  expect(await engine.translate({ ...word, text: 'Hogwarts' }, defaults, local)).toMatchObject({
    provider: 'freedict',
    text: 'Хогвартс',
  })
  expect(await engine.translate(word, { ...defaults, wordTranslator: 'freedict' }, local)).toMatchObject({
    provider: 'freedict',
  })
  expect(vault.status).not.toHaveBeenCalled()
  expect(vault.get).not.toHaveBeenCalled()
  expect(http).not.toHaveBeenCalled()
  expect(local).not.toHaveBeenCalled()
  library.close()
})

it.each(['freedict', 'openRussian'] as const)(
  'prioritizes conversational meanings in %s',
  async (provider) => {
    const lookup = packagedLookup(provider)
    for (const [word, meaning] of Object.entries({
      can: 'мочь',
      watch: 'смотреть',
      please: 'пожалуйста',
      show: 'показать',
      well: 'хорошо',
    })) {
      expect((await lookup(word)).slice(0, 3), word).toContain(meaning)
    }
    expect(await lookup('are')).not.toEqual(['ар'])
    expect((await lookup('saw')).slice(0, 3)).toEqual(expect.arrayContaining(['видеть', 'пила']))
    expect((await lookup('went'))[0]).toBe('идти')
    expect((await lookup('dogs'))[0]).toBe('собака')
    expect((await lookup('us')).slice(0, 3)).toContain('нас')
    expect(await lookup('he')).not.toContain('Он')
    expect(await lookup('еще')).toEqual(await lookup('ещё'))
    expect((await lookup('еще')).length).toBeGreaterThan(0)
  },
)

it('removes broken markup, punctuation-only answers and unmatched parentheses from FreeDict', async () => {
  const lookup = packagedLookup('freedict')
  expect(await lookup('атас')).toEqual([])
  expect(await lookup('лёгший')).not.toContain('en=')
  expect((await lookup('аня')).join(' ')).not.toMatch(/[\[\]]/)
  const meanings = await lookup('женщина')
  expect(meanings).toContain('woman')
  expect(meanings).not.toContain('woman women)')
})

it('keeps form translations separate from homonyms and filters grammatical notes in OpenRussian', async () => {
  const lookup = packagedLookup('openRussian')
  expect((await lookup('знаю'))[0]).toBe('know')
  expect(await lookup('знаю')).not.toContain('nobility')
  expect(await lookup('могу')).not.toContain('power')
  expect(await lookup('абонентная')).toEqual([])
  expect(await lookup('мне')).toContain('me')
  expect(await lookup('её')).toContain('her')
  expect((await lookup('говорили')).join(' ')).not.toMatch(/gapirish/i)
})
