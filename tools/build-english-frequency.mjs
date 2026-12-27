// Run with Node. Put en_50k.txt and eng-rus.tar.xz from public/english-frequency-NOTICE.txt
// in .output or pass the directory as the first argument.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const root = process.argv[2] ?? '.output'
const counts = new Map()
for (const line of readFileSync(join(root, 'en_50k.txt'), 'utf8').split(/\r?\n/)) {
  const [word, count] = line.split(' ')
  if (/^[a-z]+(?:'[a-z]+)*$/.test(word)) counts.set(word, Number(count))
}
if (counts.get('you') !== 28787591 || counts.size !== 46717) throw Error('Check FrequencyWords version')

const xml = execFileSync('tar', ['-xOf', join(root, 'eng-rus.tar.xz'), 'eng-rus/eng-rus.tei'], {
  encoding: 'utf8',
  maxBuffer: 128 * 1024 * 1024,
})
if (!xml.includes('<edition>2026.12.07</edition>')) throw Error('Check FreeDict version')
const parts = new Map()
for (const [entry] of xml.matchAll(/<entry>[\s\S]*?<\/entry>/g)) {
  const word = entry.match(/<orth>([a-z]+)<\/orth>/)?.[1]
  if (!word) continue
  const tags = parts.get(word) ?? new Set()
  for (const [, pos] of entry.matchAll(/<pos>([^<]+)<\/pos>/g)) tags.add(pos)
  parts.set(word, tags)
}

const roots = new Map()
function register(head, forms) {
  roots.set(head, head)
  for (const form of forms) roots.set(form, head)
}

// Irregular verbs, nouns and comparatives. Each row begins with the dictionary form.
const irregular = `
be am is was were are been being
have has had having
do does did done doing
go goes went gone going
bear bore born borne
beat beaten
become became
begin began begun
bend bent
bite bit bitten
bleed bled
blow blew blown
break broke broken
bring brought
build built
buy bought
catch caught
choose chose chosen
come came
deal dealt
dig dug
draw drew drawn
dream dreamt
drink drank drunk
drive drove driven
eat ate eaten
fall fell fallen
feel felt
fight fought
find found
fly flew flown
forget forgot forgotten
forgive forgave forgiven
freeze froze frozen
get got gotten
give gave given
grow grew grown
hang hung
hear heard
hide hid hidden
hold held
keep kept
know knew known
lay laid
lead led
learn learnt
leave left
lend lent
light lit
lose lost
make made
mean meant
meet met
pay paid
ride rode ridden
ring rang rung
rise rose risen
run ran running runs
say said
see saw seen seeing
sell sold
send sent
shake shook shaken
shoot shot
show shown
sing sang sung
sit sat
sleep slept
smell smelt
spell spelt
speak spoke spoken
spend spent
stand stood
steal stole stolen
stick stuck
strike struck
swim swam swum
take took taken
teach taught
tell told
think thought
throw threw thrown
understand understood
wake woke woken
wear wore worn
win won
work worked working works
write wrote written
child children
man men
woman women
tooth teeth
foot feet
mouse mice
goose geese
person people
hero heroes
potato potatoes
tomato tomatoes
life lives
wife wives
knife knives
leaf leaves
wolf wolves
good better best
bad worse worst
`
for (const row of irregular.trim().split('\n')) {
  const [head, ...forms] = row.split(' ')
  register(head, forms)
}

// A spelling alone can't disambiguate these from a regular inflection.
const standalone =
  'news series clothes species james always sometimes upstairs downstairs perhaps business goods willing evening wedding'
for (const word of standalone.split(' ')) {
  register(word, [])
}

function* regular(word, pos) {
  const y = /[^aeiou]y$/.test(word)
  if (pos.has('n') || pos.has('v')) {
    if (y) yield word.slice(0, -1) + 'ies'
    else if (/(s|x|z|ch|sh)$/.test(word)) yield word + 'es'
    else yield word + 's'
  }
  const stem = word.replace(/(?<!e)e$/, '')
  const doubled = /[^aeiou][aeiou][bdfglmnprst]$/.test(word) ? word + word.at(-1) : null
  if (pos.has('v')) {
    yield (y ? word.slice(0, -1) + 'i' : stem) + 'ed'
    yield word.replace(/ie$/, 'y').replace(/(?<!e)e$/, '') + 'ing'
    if (doubled) {
      yield doubled + 'ed'
      yield doubled + 'ing'
    }
  }
  if (pos.has('adj') && !parts.get(word + 'e')?.has('adj')) {
    for (const ending of ['er', 'est']) {
      const form = (y ? word.slice(0, -1) + 'i' : stem) + ending
      if (!parts.get(form)?.has('n')) yield form
      if (doubled && !parts.get(doubled + ending)?.has('n')) yield doubled + ending
    }
  }
}

// Only link observed forms to known headwords. Prefer the more common root on ties.
for (const word of counts.keys()) {
  const pos = parts.get(word)
  if (!pos || word.length < 3 || (roots.has(word) && roots.get(word) !== word)) continue
  for (const form of regular(word, pos)) {
    if (counts.has(form) && !roots.has(form)) roots.set(form, word)
  }
}

const groups = new Map()
for (const [word, count] of counts) {
  // A plural like "beginnings" can point at "beginning", itself a form of "begin".
  let head = word
  while (roots.has(head) && roots.get(head) !== head) head = roots.get(head)
  const group = groups.get(head) ?? { head, count: 0, forms: [] }
  group.count += count
  if (head !== word) group.forms.push(word)
  groups.set(head, group)
}
const selected = [...groups.values()].sort((a, b) => b.count - a.count).slice(0, 20000)
const rows = selected.map(({ head, forms }) => [head, ...forms].join(' '))
console.log('English frequency index', rows.length, 'groups,', rows.join(' ').split(/\s+/).length, 'tokens')
writeFileSync(
  'src/vocabulary/english.ts',
  [
    '// FrequencyWords (Hermit Dave) and FreeDict, adapted under CC BY-SA 4.0.',
    '// See public/english-frequency-NOTICE.txt. Generated by tools/build-english-frequency.mjs.',
    'export const english = `' + rows.join('\n') + '`',
    '',
  ].join('\n'),
)
