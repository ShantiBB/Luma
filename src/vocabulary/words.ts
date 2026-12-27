import type { Cue } from '../subtitles/timeline'
import { english } from './english'

export type WordGroup = {
  word: string
  count: number
  forms: { word: string; count: number }[]
  cues: Cue[]
}

const tokenPattern = /(\p{L}[\p{L}\p{M}]*(?:['‘’ʼ-]\p{L}[\p{L}\p{M}]*)*)/gu

// Capturing the tokens keeps punctuation and whitespace at even indices.
export function splitWords(text: string) {
  return text.split(tokenPattern)
}

function normalize(word: string) {
  return word.trim().toLowerCase().replace(/[‘’ʼ]/gu, "'").normalize('NFC')
}

// Each line starts with a headword, followed by its attested forms. The data is
// ranked by their combined frequency, independently of the current video's counts.
type Headword = { word: string; rank: number }
let index: Map<string, Headword> | undefined
function lookup(form: string) {
  if (!index) {
    index = new Map()
    for (const [position, line] of english.split('\n').entries()) {
      const forms = line.split(' ')
      const entry = { word: forms[0]!, rank: position + 1 }
      for (const word of forms) index.set(word, entry)
    }
  }
  return index.get(form)
}

function headword(form: string) {
  if (!/^[a-z]/.test(form)) return form
  // Keep contractions as one word. Strip the possessive in e.g. Harry's.
  const possessive =
    form.endsWith("'s") && !/^(?:it|that|there|he|she|what|who|where|when|why|how|here|let)'s$/.test(form)
  const base = possessive ? form.slice(0, -2) : form
  return lookup(base)?.word ?? base
}

export function lemma(word: string): string {
  return headword(normalize(word))
}

export function englishRank(word: string): number | undefined {
  return lookup(lemma(word))?.rank
}

export type CountRow = { min: number; groups: WordGroup[] }

export type RankBand = {
  from: number | null
  to: number | null
  rows: CountRow[]
}

function rankRange(rank: number | undefined) {
  if (rank === undefined) return { from: null, to: null }
  let from = 1
  for (const to of [100, 200, 300, 400, 500, 700, 1000]) {
    if (rank <= to) return { from, to }
    from = to + 1
  }
  const step = rank <= 5_000 ? 500 : rank <= 10_000 ? 1_000 : 2_000
  const to = Math.ceil(rank / step) * step
  return { from: to - step + 1, to }
}

const countThresholds = [50, 20, 10, 5, 4, 3, 2, 1]

export function countRows(groups: readonly WordGroup[]): CountRow[] {
  const rows: CountRow[] = []
  for (const group of groups) {
    const min = countThresholds.find((n) => group.count >= n) ?? 0
    const row = rows.find((row) => row.min === min)
    if (row) row.groups.push(group)
    else rows.push({ min, groups: [group] })
  }
  for (const row of rows) row.groups.sort((a, b) => a.word.localeCompare(b.word, 'en'))
  return rows.sort((a, b) => b.min - a.min)
}

// Filtering the video vocabulary must never change a word's global rank.
export function rankBands(groups: readonly WordGroup[]): RankBand[] {
  const bands = new Map<number | null, { range: ReturnType<typeof rankRange>; groups: WordGroup[] }>()
  for (const group of groups) {
    const range = rankRange(englishRank(group.word))
    const band = bands.get(range.to)
    if (band) band.groups.push(group)
    else bands.set(range.to, { range, groups: [group] })
  }
  return [...bands.values()]
    .map(({ range, groups }) => ({ ...range, rows: countRows(groups) }))
    .sort((a, b) => (a.to ?? Infinity) - (b.to ?? Infinity))
}

function byCount(a: { word: string; count: number }, b: { word: string; count: number }) {
  return b.count - a.count || a.word.localeCompare(b.word, 'en')
}

export function vocabulary(cues: readonly Cue[], sort: 'video' | 'english'): WordGroup[] {
  const groups = new Map<string, WordGroup>()
  for (const cue of [...cues].sort((a, b) => a.startMs - b.startMs)) {
    for (const match of cue.text.matchAll(tokenPattern)) {
      const form = normalize(match[0])
      const word = headword(form)
      const group: WordGroup = groups.get(word) ?? { word, count: 0, forms: [], cues: [] }
      const usage = group.forms.find((item) => item.word === form)
      if (usage) usage.count++
      else group.forms.push({ word: form, count: 1 })
      if (group.cues.at(-1) !== cue) group.cues.push(cue)
      group.count++
      groups.set(word, group)
    }
  }
  for (const group of groups.values()) group.forms.sort(byCount)
  const rank = (word: string) => lookup(word)?.rank ?? Number.MAX_SAFE_INTEGER
  return [...groups.values()].sort((a, b) => {
    if (sort === 'english') return rank(a.word) - rank(b.word) || byCount(a, b)
    return byCount(a, b)
  })
}
