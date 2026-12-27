// Shared by the offline index builder and the online dictionary adapters.
const grammar =
  /\b(?:adjective|adverb|synonym|inflection|form|spelling|participle|comparative|superlative|singular|plural|indicative|imperfective|perfective|genitive|genetive|dative|accusative|instrumental|prepositional|nominative)(?: case)? of\b/i

export function cleanMeaning(value: unknown, target: 'ru' | 'en'): string | undefined {
  if (typeof value !== 'string' || value.length > 500) return
  const text = value
    .replace(/\u0301/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
    .normalize('NFC')
  if (/[[\]{}<>=_|\\*#~+]|\p{Cc}|\p{Cf}|https?:\/\/|&(?:#\d+|[a-z]+);|^-|-$|\.\.\./iu.test(text)) return
  if (/[()]/.test(text.replace(/\([^()]*\)/g, ''))) return
  if (target === 'ru') {
    if (!/[а-яё]/i.test(text) || /[a-z]/i.test(text)) return
  } else {
    if (!/[a-z]/i.test(text) || /[а-яё]/i.test(text) || grammar.test(text)) return
  }
  return text
}
