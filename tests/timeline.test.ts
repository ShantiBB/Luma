import { describe, expect, it } from 'vitest'
import { Timeline, upcomingLines } from '../src/subtitles/timeline'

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

  it('checks nearby display intervals without treating untimed rows as coverage', () => {
    const track = new Timeline()
    track.merge([
      { startTime: 0, endTime: null, text: 'Untimed' },
      { startTime: 1, endTime: 4, text: 'Long' },
      { startTime: 2, endTime: 3, text: 'Brief' },
      { startTime: 4.12, endTime: null, text: 'Untimed again' },
    ])
    expect(track.hasCueNear(0, 250)).toBe(false)
    expect(track.hasCueNear(750, 250)).toBe(true)
    expect(track.hasCueNear(4249, 250)).toBe(true)
    expect(track.hasCueNear(4250, 250)).toBe(false)
    track.reset()
    expect(track.hasCueNear(2000, 250)).toBe(false)
  })

  it('updates cue timing by ID, preserves other loaded segments and resets IDs with the track', () => {
    const track = new Timeline()
    const first = { id: 'a', startTime: 1, endTime: 3, text: 'First' }
    const other = { id: 'b', startTime: 5, endTime: 7, text: 'Other' }
    track.merge([first, other])
    expect(track.activeAt(1500)).toHaveLength(1)
    const revised = { ...first, startTime: 8, endTime: 9, text: 'Corrected' }
    expect(track.merge([revised])).toBe(true)
    expect(track.activeAt(1500)).toEqual([])
    expect(track.cues.map((cue) => cue.text)).toEqual(['Other', 'Corrected'])
    expect(track.merge([revised])).toBe(false)
    track.reset()
    expect(track.merge([first])).toBe(true)
    expect(track.cues).toHaveLength(1)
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

  it('finds the last visible line in gaps even after a backward seek or a late segment', () => {
    const track = new Timeline()
    track.merge([
      { startTime: 1, endTime: 4, text: 'Long' },
      { startTime: 2, endTime: 3, text: 'Short' },
      { startTime: 6, endTime: 7, text: 'Next' },
    ])
    expect(track.at(999).latest).toBeUndefined()
    expect(track.at(4000).active).toEqual([])
    expect(track.at(4000).latest?.text).toBe('Long')
    expect(track.at(8000).latest?.text).toBe('Next')
    expect(track.at(5500).latest?.text).toBe('Long')
    track.merge([{ startTime: 4.5, endTime: 5, text: 'Late' }])
    expect(track.at(5500).latest?.text).toBe('Late')
    track.reset()
    expect(track.at(5500).latest).toBeUndefined()
  })

  it('prepares the next three captions separately, without joining concurrent speakers', () => {
    const track = new Timeline()
    track.merge([
      { startTime: 1, endTime: 5, text: 'First' },
      { startTime: 2, endTime: 3, text: 'Second' },
      { startTime: 2, endTime: 3, text: 'Third' },
      { startTime: 3, endTime: null, text: 'No end' },
      { startTime: 6, endTime: 7, text: 'Last' },
    ])
    const next = (ms: number) => upcomingLines(track.cues, ms, 3)
    expect(next(0)).toEqual(['First', 'Second', 'Third'])
    expect(next(1000)).toEqual(['Second', 'Third', 'Last'])
    expect(next(2500)).toEqual(['Last'])
    expect(next(5000)).toEqual(['Last'])
    expect(next(6000)).toEqual([])
  })

  it('steps between distinct starts and selects the nearest phrase on each side of a gap', () => {
    const track = new Timeline()
    const steps = (ms: number) => {
      const { previous, next } = track.at(ms)
      return [previous, next]
    }
    expect(steps(0)).toEqual([undefined, undefined])
    track.merge([
      { startTime: 1, endTime: 2, text: 'First' },
      { startTime: 4, endTime: 6, text: 'Two' },
      { startTime: 4, endTime: 5, text: 'Together' },
      { startTime: 5, endTime: 7, text: 'Last' },
    ])
    expect(steps(500)).toEqual([undefined, 1000])
    expect(steps(1000)).toEqual([undefined, 4000])
    expect(steps(2000)).toEqual([1000, 4000])
    expect(steps(4500)).toEqual([1000, 5000])
    expect(steps(5000)).toEqual([4000, undefined])
    expect(steps(7500)).toEqual([5000, undefined])
    track.merge([{ startTime: 8, endTime: 9, text: 'New segment' }])
    expect(steps(7500)).toEqual([5000, 8000])
    track.reset()
    expect(steps(7500)).toEqual([undefined, undefined])
  })

  it('can step to zero or a known start without inventing a missing end', () => {
    const track = new Timeline()
    track.merge([
      { startTime: 0, endTime: 1, text: 'Start' },
      { startTime: 2, endTime: null, text: 'No end' },
    ])
    expect(track.at(1000)).toMatchObject({ previous: 0, next: 2000 })
    expect(track.at(2000)).toMatchObject({ active: [], previous: 0, next: undefined })
    expect(track.at(2001)).toMatchObject({ active: [], previous: 2000, next: undefined })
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
