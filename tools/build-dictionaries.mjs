// Rebuild the packaged word indexes from the public snapshots listed in NOTICE.txt.
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { join } from 'node:path'
import { cleanMeaning } from '../src/translation/meaning.ts'

const root = process.argv[2] ?? '.output'
const out = 'public/dictionaries'
mkdirSync(out, { recursive: true })
const key = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[‘’ʼ]/gu, "'")
    .replace(/\u0301/gu, '')
    .normalize('NFC')
function add(index, raw, meaning) {
  const word = key(raw)
  if (!/^\p{L}[\p{L}\p{M}'-]*$/u.test(word) || !meaning || !meaning.trim()) return
  const values = index.get(word) ?? []
  const existing = values.findIndex((value) => value.toLowerCase() === meaning.toLowerCase())
  if (existing < 0) values.push(meaning)
  else if (meaning === meaning.toLowerCase()) values[existing] = meaning
  index.set(word, values)
}

function pack(name, index, parts = 1) {
  if (name.endsWith('-ru')) {
    for (const [word, values] of index) {
      const bare = word.replaceAll('ё', 'е')
      if (!index.has(bare)) index.set(bare, values)
    }
  }
  if (index.size < 10000) throw Error('Incomplete data: ' + name)
  const buckets = Array.from({ length: parts }, () => Object.create(null))
  for (const [word, values] of [...index].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    buckets[word.charCodeAt(0) % parts][word] = values.slice(0, 6)
  }
  let bytes = 0
  for (const [i, bucket] of buckets.entries()) {
    const data = gzipSync(JSON.stringify(bucket), { level: 9 })
    writeFileSync(join(out, name + '-' + i + '.json.gz'), data)
    bytes += data.length
  }
  console.log(name, index.size, bytes)
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decode = (s) => s.replace(/&(amp|lt|gt|quot|apos);/g, (_, name) => entities[name])
const free = {}
for (const pair of ['eng-rus', 'rus-eng']) {
  const xml = execFileSync('tar', ['-xOf', join(root, pair + '.tar.xz'), pair + '/' + pair + '.tei'], {
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024,
  })
  if (!xml.includes('<edition>2026.12.07</edition>')) throw Error('Check TEI format and update attribution')
  const index = new Map()
  for (const [entry] of xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)) {
    const word = entry.match(/<orth>([^<]+)<\/orth>/)?.[1]
    if (!word) continue
    for (const [, value] of entry.matchAll(/<quote>([^<]+)<\/quote>/g)) {
      const meaning = cleanMeaning(decode(value), pair === 'eng-rus' ? 'ru' : 'en')
      if (meaning) add(index, decode(word), meaning)
    }
  }
  free[pair.slice(0, 2)] = index
}

const en = new Map(),
  ru = new Map(),
  forms = new Map(),
  rows = []
for (const file of ['nouns', 'verbs', 'adjectives', 'others']) {
  const [header, ...lines] = readFileSync(join(root, file + '.csv'), 'utf8').split(/\r?\n/)
  if (!header.startsWith('bare\taccented\ttranslations_en\t')) throw Error('Unexpected columns')
  const columns = header
    .split('\t')
    .flatMap((name, i) =>
      /^(sg_|pl_|past_|presfut_|imperative_|decl_|short_|comparative|superlative)/.test(name) ? [i] : [],
    )
  for (const [i, line] of lines.entries()) {
    const row = line.split('\t')
    if (row[2]) rows.push({ row, columns, file, position: i / lines.length })
  }
}
// Merge the frequency-ordered files before building either index. Reading all nouns
// first would put "банка" ahead of "мочь" even when both dictionaries agree.
rows.sort((a, b) => a.position - b.position)
// In the CSV these personal pronouns only have case labels (e.g. dative of "I").
const pronouns = new Map(
  Object.entries({
    меня: 'me',
    мне: 'me',
    тебя: 'you',
    тебе: 'you',
    его: 'his, him, its',
    ему: 'him, it',
    её: 'her, hers',
    ей: 'her',
    нас: 'us',
    нам: 'us',
    вам: 'you',
    им: 'them',
    она: 'she, it',
    оно: 'it',
  }),
)
for (const { row, file, columns } of rows) {
  const [word, , gloss] = row
  if (!cleanMeaning(word, 'ru')) continue
  // Two corrupt verb glosses in the pinned snapshot. The noun знать has its own row.
  let corrected = gloss
  if (file === 'verbs' && word === 'знать') corrected = gloss.split(', aristocracy')[0]
  if (file === 'verbs' && word === 'говорить') corrected = gloss.replace('talk gapirish', 'talk')
  if (file === 'others') corrected = pronouns.get(word) ?? gloss
  const meanings = corrected
    .split(/[,;]\s*(?![^()]*\))/)
    .map((value) => cleanMeaning(value, 'en'))
    .filter(Boolean)
  for (const value of meanings) {
    const english = value.replace(/\s*\([^)]*\)/g, '').trim()
    add(ru, word, value)
    if (english !== 'US') add(en, english.replace(/^(?:to|an?) /i, ''), word)
  }
  // Import the senses from this row only. A different part of speech with the same
  // spelling may have different senses and never produce this inflection.
  for (const column of columns) {
    for (const form of row[column]?.split(/[,;\/]/) ?? []) {
      if (form) for (const value of meanings) add(forms, form.replaceAll("'", ''), value)
    }
  }
}
// Prefer senses confirmed in the reverse dictionary and by both sources.
function rank(index, other, reverse) {
  for (const [word, values] of index) {
    const matches = other.get(word)?.map(key) ?? []
    const score = (value) => {
      const position = matches.indexOf(key(value))
      return (
        (position < 0 ? 0 : 1 + 1 / (position + 1)) +
        (reverse.get(key(value))?.some((v) => key(v) === word) ? 1 : 0)
      )
    }
    values.sort((a, b) => score(b) - score(a))
  }
}
rank(free.en, en, free.ru)
rank(free.ru, ru, free.en)
rank(en, free.en, ru)
// Prefer the lemma for common irregular forms. Keep direct senses like saw (пила).
for (const index of [free.en, en]) {
  for (const [lemma, variants] of [
    ['be', ['am', 'is', 'are', 'was', 'were', 'been']],
    ['do', ['does', 'did', 'done']],
    ['have', ['has', 'had']],
    ['go', ['went', 'gone']],
    ['see', ['saw', 'seen']],
    ['get', ['got', 'gotten']],
    ['make', ['made']],
    ['say', ['said']],
    ['take', ['took', 'taken']],
    ['know', ['knew', 'known']],
    ['give', ['gave', 'given']],
    ['come', ['came']],
    ['run', ['ran']],
    ['child', ['children']],
  ]) {
    const meanings = index.get(lemma)
    if (!meanings) continue
    for (const variant of variants) {
      const direct = lemma === 'be' ? [] : (index.get(variant) ?? [])
      index.set(variant, [...new Set([...meanings.slice(0, 2), ...direct])])
    }
  }
  // The available senses are abbreviations or comparative constructions, not articles.
  for (const article of ['the', 'a', 'an']) index.delete(article)
}
pack('freedict-en', free.en)
pack('freedict-ru', free.ru)
// Direct headwords take priority over an ambiguous inflected form.
for (const [form, values] of forms) if (!ru.has(form)) ru.set(form, values)
pack('openRussian-en', en)
pack('openRussian-ru', ru, 8)
