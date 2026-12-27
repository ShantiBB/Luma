import { describe, expect, it, vi } from 'vitest'
import { defaults } from '../src/library/settings'
import { createLineBuffer, lookupId } from '../src/translation/lookup'
import type { Input, Result } from '../src/translation/model'

const input: Input = { kind: 'line', language: 'en', text: 'Ready?' }
const id = lookupId(input, defaults)
const translation: Result = { text: 'Готов?', provider: 'deepl', cached: false }

describe('player translation buffer', () => {
  it('shares in-flight work and makes a successful response available synchronously', async () => {
    const request = vi.fn(async () => translation)
    const buffer = createLineBuffer(request)
    const first = buffer.load(input, id)
    expect(buffer.peek(id)).toBeUndefined()
    expect(buffer.load(input, id)).toBe(first)
    await first
    expect(buffer.peek(id)).toEqual(translation)
    expect(await buffer.load(input, id)).toEqual(translation)
    expect(request).toHaveBeenCalledOnce()
  })

  it('does not retain failures from lookahead when the line becomes current', async () => {
    const request = vi
      .fn<() => Promise<Result>>()
      .mockResolvedValueOnce({ error: 'offline' })
      .mockResolvedValueOnce(translation)
    const buffer = createLineBuffer(request)
    await buffer.load(input, id)
    expect(buffer.peek(id)).toBeUndefined()
    expect(await buffer.load(input, id)).toEqual(translation)
    expect(request).toHaveBeenCalledTimes(2)
  })

  it('isolates languages, providers, fallback settings and cache resets', () => {
    expect(lookupId({ ...input, language: 'ru' }, defaults)).not.toBe(id)
    expect(lookupId(input, { ...defaults, translator: 'chrome' })).not.toBe(id)
    expect(lookupId(input, { ...defaults, autoFallback: true })).not.toBe(id)
    expect(lookupId(input, { ...defaults, translationRevision: 'reset' })).not.toBe(id)
    expect(lookupId(input, { ...defaults, panelOpen: true, wordTranslator: 'freedict' })).toBe(id)
  })
})
