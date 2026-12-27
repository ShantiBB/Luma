import { wordKey } from '../library/marks'
import { cleanMeaning } from './meaning'
import { retryAfter } from './retry'
import type { Direction, Entry, Failure } from './model'

type Reply = { entry: Entry } | { error: Failure; wait?: number }

export async function microsoftEntry(
  word: string,
  pair: Direction,
  key: string,
  region: string,
  signal: AbortSignal,
  http: typeof fetch,
): Promise<Reply> {
  const url =
    'https://api.cognitive.microsofttranslator.com/dictionary/lookup?api-version=3.0&from=' +
    pair.source +
    '&to=' +
    pair.target
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Ocp-Apim-Subscription-Key': key,
  }
  if (region && region !== 'global') headers['Ocp-Apim-Subscription-Region'] = region
  let response: Response
  try {
    response = await http(url, {
      method: 'POST',
      headers,
      body: JSON.stringify([{ Text: word }]),
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    return { error: signal.aborted ? 'temporary' : 'offline' }
  }
  if (response.status === 401 || response.status === 403) return { error: 'denied', wait: 1e15 }
  if (response.status === 429) return { error: 'rate', wait: retryAfter(response, 60_000) }
  if (!response.ok) return { error: 'temporary', wait: retryAfter(response, 300_000) }
  const data = await response.json().catch(() => null)
  if (!Array.isArray(data?.[0]?.translations)) return { error: 'temporary' }
  const meanings = list(data[0].translations)
    .map((t) => t.displayTarget)
    .filter((value): value is string => typeof value === 'string' && !!value.trim())
  if (!meanings.length) return { error: 'no-entry' }
  return {
    entry: {
      meanings: [...new Set(meanings)].slice(0, 6),
      source:
        'https://learn.microsoft.com/azure/ai-services/translator/text-translation/reference/v3/dictionary-lookup',
    },
  }
}

function list(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item) => item && typeof item === 'object') : []
}

function sourceLink(raw: unknown, word: string) {
  if (typeof raw === 'string' && raw.startsWith('https://en.wiktionary.org/wiki/')) return raw
  return 'https://en.wiktionary.org/wiki/' + encodeURIComponent(word)
}

// Submeanings belong to their parent sense. In "run", the ordinary motion senses
// are nested before the unrelated meanings for liquids and businesses.
function* senses(items: unknown): Generator<Record<string, unknown>> {
  for (const sense of list(items)) {
    const tags = Array.isArray(sense.tags) ? sense.tags : []
    if (tags.some((tag) => ['form of', 'obsolete', 'archaic', 'letter', 'misspelling'].includes(tag)))
      continue
    if (tags.includes('alt of') && !tags.includes('contraction')) continue
    yield sense
    yield* senses(sense.subsenses)
  }
}

function glosses(definition: unknown): string[] {
  if (typeof definition !== 'string') return []
  // Wiktionary includes usage notes, romanizations and explanations alongside short glosses.
  const text = definition.replace(/\([^()]*\)/g, '').trim()
  if (/^(inflection of|used to|the name of the|the .* letter of)\b/i.test(text)) return []
  const short = text.replace(/^.*\bpronoun:\s*/i, '').split(':')[0]!
  return short
    .split(/[,;]/)
    .map((part) => part.trim().replace(/\.$/, ''))
    .filter((part) => part.split(/\s+/).length <= 5)
}

export async function requestEntry(
  word: string,
  pair: Direction,
  signal: AbortSignal,
  http: typeof fetch,
): Promise<Reply> {
  const url =
    'https://freedictionaryapi.com/api/v1/entries/' +
    pair.source +
    '/' +
    encodeURIComponent(word) +
    '?translations=true'
  let response: Response
  try {
    response = await http(url, {
      method: 'GET',
      signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
    })
  } catch {
    return { error: signal.aborted ? 'temporary' : 'offline' }
  }
  if (response.status === 404) return { error: 'no-entry' }
  if (response.status === 429) {
    return {
      error: 'rate',
      wait: retryAfter(response, 3_600_000 - (Date.now() % 3_600_000)),
    }
  }
  if (!response.ok) return { error: 'temporary', wait: retryAfter(response, 300_000) }
  const data = await response.json().catch(() => null)
  if (!Array.isArray(data?.entries)) return { error: 'temporary' }
  const unique = new Map<string, string>()
  function add(value: unknown) {
    if (unique.size >= 6) return
    const text = cleanMeaning(value, pair.target)
    if (!text) return
    const key = wordKey(text)
    if (key !== word && !unique.has(key)) unique.set(key, text)
  }
  const entries = list(data.entries)
  const explanations: string[] = []
  const extra: unknown[] = []
  for (const entry of entries) {
    if (entry.partOfSpeech === 'character') continue
    // Avoid replacing a missing pronoun translation with the verb "to you" (выкать).
    if (entries[0]?.partOfSpeech === 'pronoun' && entry.partOfSpeech !== 'pronoun') continue
    for (const sense of senses(entry.senses)) {
      const words = list(sense.translations)
        .filter((item) => (item.language as { code?: string } | undefined)?.code === pair.target)
        .map((item) => item.word)
      // Give subsequent senses space in the tooltip before filling it with synonyms.
      const secondary = Array.isArray(sense.tags) && sense.tags.includes('vulgar')
      const count = secondary ? 0 : 2
      words.slice(0, count).forEach(add)
      extra.push(...words.slice(count))
      if (pair.target === 'en') explanations.push(...glosses(sense.definition))
    }
  }
  extra.forEach(add)
  if (!unique.size) explanations.forEach(add)
  if (!unique.size) return { error: 'no-entry' }
  const source = sourceLink(data.source?.url, word)
  return { entry: { meanings: [...unique.values()], source } }
}
