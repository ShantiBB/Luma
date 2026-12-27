import { expect, test } from 'vitest'
import { parseSnapshot } from '../src/platforms/kino-watch/bridge'

test('the adapter accepts subtitle data for this session only, never raw page objects', () => {
  const snapshot = {
    language: 'eng',
    trackId: 'tf1',
    rows: [{ text: 'One line.', startTime: 2.4, endTime: 3.6 }],
  }
  const message = (data: unknown) => JSON.stringify({ session: 'a', data })
  expect(parseSnapshot(message(snapshot), 'a')).toEqual(snapshot)
  expect(parseSnapshot(message(null), 'a')).toBeNull()
  expect(parseSnapshot(message(snapshot), 'b')).toBeUndefined()
  expect(parseSnapshot(snapshot, 'a')).toBeUndefined()
  expect(parseSnapshot('{', 'a')).toBeUndefined()
  expect(parseSnapshot(message({ ...snapshot, rows: [{ text: 1 }] }), 'a')).toBeUndefined()
})
