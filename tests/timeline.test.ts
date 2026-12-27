import { describe, expect, it } from 'vitest'
import { Timeline } from '../src/subtitles/timeline'

describe('Timeline', () => {
  it('rounds player seconds to milliseconds and orders late segments by start time', () => {
    const track = new Timeline()
    expect(track.merge([{ startTime: 121.4782888888783, endTime: 123.4806, text: 'Next' }])).toBe(true)
    expect(track.merge([{ startTime: 118.6843, endTime: 121.4782888888889, text: 'First' }])).toBe(true)
    expect(track.cues).toEqual([
      { startMs: 118684, endMs: 121478, text: 'First' },
      { startMs: 121478, endMs: 123481, text: 'Next' },
    ])
  })

  it('ignores a repeated segment without losing a replayed phrase or simultaneous speakers', () => {
    const track = new Timeline()
    const first = { startTime: 598.4543, endTime: 599.9981, text: 'Ready?' }
    track.merge([first, { ...first, startTime: 598.4541 }])
    const previous = track.cues
    expect(previous).toHaveLength(1)
    expect(track.merge([first])).toBe(false)
    expect(track.cues).toBe(previous)
    expect(
      track.merge([
        { ...first, text: 'Ready.' },
        { ...first, startTime: 600, endTime: 602 },
      ]),
    ).toBe(true)
    expect(track.cues.map((cue) => cue.text)).toEqual(['Ready?', 'Ready.', 'Ready?'])
    expect(previous).toHaveLength(1)
  })

  it('uses half-open intervals even across seeks, nested cues and missing end times', () => {
    const track = new Timeline()
    track.merge([
      { startTime: 0, endTime: null, text: 'Untimed' },
      { startTime: 1, endTime: 5, text: 'Long' },
      { startTime: 2, endTime: 3, text: 'Brief' },
      { startTime: 3, endTime: 4, text: 'Next' },
    ])
    const active = (ms: number) => track.activeAt(ms).map((cue) => cue.text)
    expect(track.cues[0]?.endMs).toBeNull()
    expect(active(999)).toEqual([])
    expect(active(1000)).toEqual(['Long'])
    expect(active(3000)).toEqual(['Long', 'Next'])
    expect(active(4500)).toEqual(['Long'])
    expect(active(5000)).toEqual([])
    expect(active(2999)).toEqual(['Long', 'Brief'])
  })

  it('reuses active results between changes and updates them when another segment arrives', () => {
    const track = new Timeline()
    track.merge([{ startTime: 0, endTime: 3, text: 'Current' }])
    const current = track.activeAt(1000)
    expect(track.activeAt(1500)).toBe(current)
    track.merge([{ startTime: 1, endTime: 2, text: 'New' }])
    expect(track.activeAt(1500).map((cue) => cue.text)).toEqual(['Current', 'New'])
    expect(track.activeAt(2000)).toEqual(current)
  })

  it('discards invalid intervals and blank cues without replacing the snapshot', () => {
    const track = new Timeline()
    const before = track.cues
    expect(
      track.merge([
        { startTime: NaN, endTime: 3, text: 'Invalid start' },
        { startTime: 0, endTime: Infinity, text: 'Invalid end' },
        { startTime: 0.1, endTime: 0.1001, text: 'Empty after rounding' },
        { startTime: 3, endTime: 2, text: 'Backwards' },
        { startTime: 2, endTime: 3, text: '   ' },
      ]),
    ).toBe(false)
    expect(track.cues).toBe(before)
  })

  it('converts WebVTT markup to plain text, keeping line breaks and literal characters', () => {
    const track = new Timeline()
    track.merge([
      {
        startTime: 0,
        endTime: 2,
        text: '<v Jo><i>A &amp; B</i>\r\n<00:01.100><c.red>Don&#39;t</c> &lt;go&gt; &#x1F44B;</v>',
      },
      { startTime: 2, endTime: 3, text: '<b>1 < 2</b><br>5 > 4 &amp;lt;' },
      { startTime: 3, endTime: 5, text: '<i></i>' },
    ])
    expect(track.cues.map((cue) => cue.text)).toEqual(["A & B\nDon't <go> 👋", '1 < 2\n5 > 4 &lt;'])
  })

  it('resets the cue list, deduplication and active result on a track change', () => {
    const track = new Timeline()
    const rows = [{ startTime: 0, endTime: 10, text: 'Start' }]
    track.merge(rows)
    expect(track.activeAt(0)).toHaveLength(1)
    track.reset()
    expect(track.cues).toEqual([])
    expect(track.activeAt(0)).toEqual([])
    expect(track.merge(rows)).toBe(true)
    expect(track.activeAt(0)).toHaveLength(1)
  })

  it('keeps unknown entities literal and handles malformed Unicode values as text', () => {
    const track = new Timeline()
    track.merge([{ startTime: 0, endTime: 2, text: '&constructor; &#xD800; &#1114112;' }])
    expect(track.cues[0]?.text).toBe('&constructor; � �')
  })
})
