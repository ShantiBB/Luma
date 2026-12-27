import { expect, test } from 'vitest'
import { captionSource, parseTimedText, watchId } from '../src/platforms/youtube/timedtext'
import { Timeline } from '../src/subtitles/timeline'

const id = 'M7lc1UVf-VE'
const request = '/api/timedtext?fmt=json3&lang=en&v=' + id
const video = (path: string) => watchId(new URL(path, 'https://www.youtube.com'))

test('keeps the same ID across watch timestamps and playlists, excludes other player surfaces', () => {
  expect(video('/watch?list=abc&v=' + id + '&t=4')).toBe(id)
  for (const path of ['/', '/shorts/' + id, '/embed/' + id, '/watch?v=' + id + 'a', '/watch?v=123'])
    expect(video(path)).toBeNull()
})

test('only accepts YouTube JSON3 and discards URL tokens, preserving the selected translation', () => {
  expect(
    captionSource('https://www.youtube.com' + request + '&signature=secret&kind=asr&tlang=ru'),
  ).toEqual({
    video: id,
    lang: 'en',
    translated: 'ru',
    name: '',
    auto: true,
  })
  for (const url of [
    'https://example.org' + request,
    request.replace('json3', 'vtt'),
    request.replace('timedtext', 'timedtext/other'),
    request.replace(id, 'short'),
    request.replace('lang=en', ''),
  ])
    expect(captionSource(url)).toBeUndefined()
})

test('manual captions retain concurrent speakers, spacing, punctuation and line breaks', () => {
  const rows = parseTimedText(
    JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 5000, id: 1 },
        {
          tStartMs: 100,
          dDurationMs: 1600,
          segs: [{ utf8: 'Hello' }, { utf8: ', ' }, { utf8: 'there!\nNext.' }],
        },
        { tStartMs: 1300, dDurationMs: 2000, segs: [{ utf8: 'Hi!' }] },
      ],
    }),
    false,
  )
  expect(rows).toEqual([
    { startTime: 0.1, endTime: 1.7, text: 'Hello, there!\nNext.' },
    { startTime: 1.3, endTime: 3.3, text: 'Hi!' },
  ])
})

test('auto captions drop rolling-window control events and stop at the next spoken line', () => {
  const rows = parseTimedText(
    {
      events: [
        { tStartMs: 0, dDurationMs: 4400, segs: [{ utf8: 'We' }, { utf8: ' went', tOffsetMs: 170 }] },
        { tStartMs: 2100, dDurationMs: 1200, aAppend: 1, segs: [{ utf8: '\n' }] },
        { tStartMs: 2101, dDurationMs: 1300, segs: [{ utf8: 'home.' }] },
        { tStartMs: 8000, dDurationMs: 1500, segs: [{ utf8: 'Later.' }] },
      ],
    },
    true,
  )
  const timeline = new Timeline()
  timeline.merge(rows)
  expect(timeline.cues).toHaveLength(3)
  expect(timeline.at(2100).active).toEqual([{ startMs: 0, endMs: 2101, text: 'We went' }])
  expect(timeline.at(2101)).toMatchObject({ previous: 0, next: 8000, active: [{ text: 'home.' }] })
  expect(timeline.at(5000).active).toEqual([])
})

test('empty or invalid responses cannot replace native captions', () => {
  for (const body of [
    null,
    '',
    'not json',
    {},
    {
      events: [
        null,
        { tStartMs: -1, dDurationMs: 2, segs: [{ utf8: 'bad' }] },
        { tStartMs: 0, dDurationMs: 0, segs: [{ utf8: 'bad' }] },
        { tStartMs: 0, dDurationMs: 1000, segs: [null, { utf8: 42 }] },
      ],
    },
  ])
    expect(parseTimedText(body, false)).toEqual([])
})
