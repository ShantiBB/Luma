import { expect, it } from 'vitest'
import { parseVtt, trackOffset } from '../src/platforms/kino-watch/vtt'
import type { RawCue } from '../src/subtitles/timeline'

it('reads absolute WebVTT timings, identifiers and multiline text without rendering markup', () => {
  const source = [
    '\uFEFFWEBVTT English',
    'X-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:0',
    '',
    'NOTE ignored',
    '00:20:01.000 --> 00:20:03.000',
    'This is a comment',
    '',
    'STYLE',
    '::cue {color:white}',
    '',
    '1',
    '00:20:00.700 --> 00:20:01.701 align:start',
    '<i>Here</i>',
    '&amp; there.',
    '',
    '01:03:07.005 --> 01:03:10.000',
    'Later.',
  ].join('\r\n')
  expect(parseVtt(source)).toEqual({
    complete: true,
    cues: [
      { startTime: 1200.7, endTime: 1201.701, text: '<i>Here</i>\n&amp; there.' },
      { startTime: 3787.005, endTime: 3790, text: 'Later.' },
    ],
  })
})

it('skips malformed blocks and prevents oversized cues and non-WebVTT documents', () => {
  const valid = '00:00:03.212 --> 00:00:04.505\nGood.'
  const blocks = [
    '00:61:01.000 --> 00:61:02.000\nBad minute',
    '00:00:02.000 --> 00:00:01.000\nBackwards',
    '00:00:02.000 --> 00:00:02.000\nZero',
    '00:00:02.000 --> 00:00:03.000',
    '00:00:02.000 --> 00:00:03.000\n' + 'x'.repeat(16_385),
    valid,
  ]
  expect(parseVtt('WEBVTT\n\n' + blocks.join('\n\n') + '\n')).toEqual({
    complete: false,
    cues: [{ startTime: 3.212, endTime: 4.505, text: 'Good.' }],
  })
  expect(parseVtt('<html>\n\n' + valid)).toEqual({ complete: false, cues: [] })
  expect(parseVtt('WEBVTT\n\n' + valid + '\n\n' + 'x'.repeat(1_000_000))).toEqual({
    complete: false,
    cues: [],
  })
  expect(parseVtt('WEBVTT\n\n')).toEqual({ complete: true, cues: [] })
})

const segment = [
  { startTime: 3.212, endTime: 4.505, text: '<i>Here</i>\n&amp; there.' },
  { startTime: 7.5, endTime: 9, text: 'Second.' },
]
function shifted(seconds: number): RawCue[] {
  return segment.map(({ startTime, endTime, text }) => ({
    startTime: startTime + seconds,
    endTime: endTime + seconds,
    text,
  }))
}

it('calibrates with distinct cues and preserves the fractional clock offset in seconds', () => {
  const native = shifted(-0.2261222222)
  native[0]!.text = 'Here    & there.'
  expect(trackOffset(segment, [...native, native[1]!])).toBeCloseTo(-0.2261222222, 8)
  expect(trackOffset(segment, segment)).toBe(0)
})

it('declines weak, ambiguous, drifting or mismatched references', () => {
  const native = shifted(0.25)
  expect(trackOffset([], native)).toBeUndefined()
  expect(trackOffset(segment, [native[0]!, native[0]!])).toBeUndefined()
  expect(trackOffset(segment, [...native, ...shifted(0.5)])).toBeUndefined()
  expect(trackOffset(segment, [native[0]!, shifted(0.5)[1]!])).toBeUndefined()
  expect(trackOffset(segment, [native[0]!, { ...native[1]!, endTime: 12 }])).toBeUndefined()
  expect(trackOffset(segment, [native[0]!, { ...native[1]!, endTime: null }])).toBeUndefined()
  expect(trackOffset(segment, shifted(600))).toBeUndefined()
})
