import { describe, expect, it } from 'vitest'
import type { Cue } from '../src/subtitles/timeline'
import { english } from '../src/vocabulary/english'
import { countRows, englishRank, lemma, rankBands, splitWords, vocabulary } from '../src/vocabulary/words'

function cue(startMs: number, text: string): Cue {
  return { startMs, endMs: startMs + 900, text }
}

describe('local English headwords', () => {
  it('keeps the original line intact when extracting words for both subtitle views', () => {
    const line = 'Don’t stop, Johnʼs here!\nБежим?'
    const parts = splitWords(line)
    expect(parts.join('')).toBe(line)
    expect(parts.filter((_, i) => i % 2 === 1)).toEqual(['Don’t', 'stop', 'Johnʼs', 'here', 'Бежим'])
  })
  it('groups regular forms, irregular verbs, noun plurals and comparatives', () => {
    const families = {
      run: ['Run', 'RAN', 'running', 'runs'],
      be: ['is', 'am', 'was', 'were', 'been', 'being', 'are'],
      go: ['goes', 'going', 'went', 'gone'],
      watch: ['watches', 'watching', 'watched'],
      study: ['studying', 'studies', 'studied'],
      stop: ['stopping', 'stopped'],
      make: ['making', 'made'],
      child: ['children'],
      box: ['boxes'],
      happy: ['happier', 'happiest'],
      write: ['wrote', 'written', 'writing'],
    }
    for (const [head, forms] of Object.entries(families)) {
      for (const form of forms) expect(lemma(form)).toBe(head)
    }
  })

  it('preserves independent words, contractions, unknown spelling and lower-case Russian', () => {
    for (const word of [
      'runner',
      'news',
      'thing',
      'king',
      'this',
      'evening',
      'james',
      'class',
      'hogwarts',
    ]) {
      expect(lemma(word)).toBe(word)
    }
    expect(lemma('  RUNNERS ')).toBe('runner')
    expect(lemma('It’s')).toBe("it's")
    expect(lemma('don’t')).toBe("don't")
    expect(lemma('Harry’s')).toBe('harry')
    expect(lemma('ХОРОШО')).toBe('хорошо')
  })

  it('has a single stable key for every packaged form and marks lookup', () => {
    const seen = new Set<string>()
    const collisions = []
    for (const line of english.split('\n')) {
      const forms = line.split(' ')
      for (const word of forms) {
        if (seen.has(word) || lemma(word) !== forms[0]) collisions.push(word)
        seen.add(word)
      }
    }
    expect(collisions).toEqual([])
  })
})

describe('video vocabulary', () => {
  it('counts tokens separately but keeps one example per cue in chronological order', () => {
    const first = cue(1_000, 'Run, run!')
    const second = cue(3_000, 'Running, ran, runs.')
    const last = cue(5_000, 'Run, run!')
    const input = Object.freeze([last, first, second])
    expect(vocabulary(input, 'video')).toEqual([
      {
        word: 'run',
        count: 7,
        forms: [
          { word: 'run', count: 4 },
          { word: 'ran', count: 1 },
          { word: 'running', count: 1 },
          { word: 'runs', count: 1 },
        ],
        cues: [first, second, last],
      },
    ])
  })

  it('retains names, articles, contractions, compounds and Russian tokens in one list', () => {
    const input = [cue(0, "I’m Harry. I'm a runner. Привет, Пётр! Two-way… 123.")]
    expect(vocabulary(input, 'video').map((group) => group.word)).toEqual([
      "i'm",
      'a',
      'harry',
      'runner',
      'two-way',
      'пётр',
      'привет',
    ])
  })

  it('switches the order without dropping rare words, injecting new words or changing video counts', () => {
    const input = [cue(0, 'Qzxy Qzxy Qzxy Qzxy. Wizard, wizards, wizard! Run, running… The.')]
    const video = vocabulary(input, 'video')
    expect(video.map((item) => item.word)).toEqual(['qzxy', 'wizard', 'run', 'the'])
    expect(vocabulary(input, 'english')).toEqual([...video].reverse())
    expect(vocabulary([], 'english')).toEqual([])
  })

  it('combines different English ranks, unranked terms and Russian in the same video count rows', () => {
    const first = cue(0, 'Wizards! Run, you, Qzxy. Привет, берег.')
    const second = cue(1000, 'БЕРЕГ, wizard, running! Qzxy, привет, you. Сегодня.')
    const input = Object.freeze(vocabulary([first, second], 'english'))
    const rows = countRows(input)
    expect(rows.map(({ min, groups }) => [min, groups.map((group) => group.word)])).toEqual([
      [2, ['qzxy', 'run', 'wizard', 'you', 'берег', 'привет']],
      [1, ['сегодня']],
    ])
    expect(rows[0]!.groups[1]!.cues).toEqual([first, second])
    expect(countRows([])).toEqual([])
  })
})

describe('English frequency bands', () => {
  const words = english.split('\n').map((line) => line.split(' ')[0]!)
  const group = (rank: number, count = 1) => ({ word: words[rank - 1]!, count, forms: [], cues: [] })

  it('uses the one-based headword rank for all forms and leaves unknown terms unranked', () => {
    expect(englishRank(words[0]!)).toBe(1)
    expect(englishRank('  WERE  ')).toBe(words.indexOf('be') + 1)
    expect(englishRank('children’s')).toBe(englishRank('child'))
    expect(englishRank('qzxy')).toBeUndefined()
    expect(englishRank('привет')).toBeUndefined()
  })

  it('keeps both ends of each band together as the step changes at 5000 and 10000', () => {
    const ends = [
      100, 200, 300, 400, 500, 700, 1000,
      1500, 2000, 2500, 3000, 3500, 4000, 4500, 5000,
      6000, 7000, 8000, 9000, 10000,
      12000, 14000, 16000, 18000, 20000,
    ]
    const ranges = ends.map((to, i) => ({ from: (ends[i - 1] ?? 0) + 1, to }))
    const input = Object.freeze(ranges.flatMap(({ from, to }) => [group(from), group(to)]).reverse())
    const bands = rankBands(input)
    expect(bands.map(({ from, to }) => ({ from, to }))).toEqual(ranges)
    for (const { from, to, rows } of bands) {
      expect(rows).toHaveLength(1)
      const ranks = rows[0]!.groups.map(({ word }) => englishRank(word)!)
      expect(ranks.sort((a, b) => a - b)).toEqual([from, to])
    }
  })

  it('sorts video count buckets descending and their contents alphabetically without losing groups', () => {
    const counts = [1, 2, 3, 4, 5, 9, 10, 19, 20, 49, 50, 82]
    const input = counts.map((count, i) => group(i + 1, count))
    const [band] = rankBands(input)
    expect(countRows(input)).toEqual(band!.rows)
    expect(band!.rows.map(({ min }) => min)).toEqual([50, 20, 10, 5, 4, 3, 2, 1])
    expect(band!.rows.map(({ groups }) => groups.map((g) => g.count).sort((a, b) => a - b))).toEqual([
      [50, 82],
      [20, 49],
      [10, 19],
      [5, 9],
      [4],
      [3],
      [2],
      [1],
    ])
    for (const { groups } of band!.rows) {
      const terms = groups.map((g) => g.word)
      expect(terms).toEqual([...terms].sort((a, b) => a.localeCompare(b, 'en')))
    }
    expect(new Set(band!.rows.flatMap((row) => row.groups))).toEqual(new Set(input))
  })

  it('skips empty bands, keeps actual occurrences of unknown terms last and preserves examples', () => {
    const unknown = vocabulary([cue(0, 'Qzxy, qzxy!')], 'video')[0]!
    const far = group(3501)
    expect(rankBands([unknown, far])).toEqual([
      { from: 3501, to: 4000, rows: [{ min: 1, groups: [far] }] },
      { from: null, to: null, rows: [{ min: 2, groups: [unknown] }] },
    ])
    expect(rankBands([])).toEqual([])
  })
})
