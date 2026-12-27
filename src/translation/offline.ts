import type { Direction, Entry } from './model'
import { lemma } from '../vocabulary/words'

type Index = Record<string, string[]>
const recent = new Map<string, Promise<Index>>()

async function load(path: string) {
  const response = await fetch(chrome.runtime.getURL(path))
  if (!response.ok || !response.body) throw new Error('Missing local dictionary')
  const json = response.body.pipeThrough(new DecompressionStream('gzip'))
  return new Response(json).json() as Promise<Index>
}

export async function offlineEntry(
  provider: 'freedict' | 'openRussian',
  word: string,
  pair: Direction,
): Promise<{ entry: Entry } | { error: 'no-entry' }> {
  const key = word.replace(/\u0301/gu, '')
  const part = provider === 'openRussian' && pair.source === 'ru' ? key.charCodeAt(0) % 8 : 0
  const path = 'dictionaries/' + provider + '-' + pair.source + '-' + part + '.json.gz'
  const pending = recent.get(path) ?? load(path)
  recent.delete(path)
  recent.set(path, pending)
  if (recent.size > 2) recent.delete(recent.keys().next().value!)
  const index = await pending.catch((error) => {
    recent.delete(path)
    throw error
  })
  // Preserve direct entries and their homonyms before looking up an English lemma.
  const plural = pair.source === 'en' && /^[a-z]{3,}s$/.test(key) && !key.endsWith('ss')
  let headword = key
  if (pair.source === 'en' && !Object.hasOwn(index, headword)) {
    headword = lemma(key)
    if (plural && !Object.hasOwn(index, headword)) headword = key.slice(0, -1)
  }
  if (!Object.hasOwn(index, headword)) return { error: 'no-entry' }
  const source =
    provider === 'freedict'
      ? 'https://freedict.org/downloads/'
      : 'https://en.openrussian.org/dictionary-data'
  return { entry: { meanings: index[headword]!, source } }
}
