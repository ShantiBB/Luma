import { describe, expect, it, vi } from 'vitest'
import { defaults } from '../src/library/settings'
import { createLineBuffer, lookupId } from '../src/translation/lookup'
import type { Input, Result } from '../src/translation/model'

const input: Input = { kind: 'line', language: 'en', text: 'Ready?' }
const id = lookupId(input, defaults)
const translation: Result = { text: 'Готов?', provider: 'deepl', cached: false }

describe('player translation buffer', () => {
  it('lets the panel share the current lookup even when the response is an error', async () => {
    const pending = Promise.withResolvers<Result>()
    const request = vi.fn(() => pending.promise)
    const buffer = createLineBuffer(request)
    const current = buffer.load(input, id)
    const panel = buffer.loadPanel(input, id, new AbortController().signal)
    pending.resolve({ error: 'temporary' })
    expect(await panel).toEqual(await current)
    expect(request).toHaveBeenCalledOnce()
  })

  it('displays a persistent hit before the panel delay without starting a translation', async () => {
    const request = vi.fn(async () => translation)
    const read = vi.fn(async () => ({ ...translation, cached: true }))
    const buffer = createLineBuffer(request, read)
    expect(await buffer.read(input, id)).toMatchObject({ text: 'Готов?', cached: true })
    expect(buffer.peek(id)).toMatchObject({ text: 'Готов?' })
    await buffer.loadPanel(input, id, new AbortController().signal)
    expect(request).not.toHaveBeenCalled()
    expect(read).toHaveBeenCalledOnce()
  })

  it('lets playback pass queued panel rows and drops scrolled-away rows before billing', async () => {
    const first = Promise.withResolvers<Result>()
    const request = vi.fn<(input: Input) => Promise<Result>>()
      .mockReturnValueOnce(first.promise)
      .mockResolvedValue(translation)
    const buffer = createLineBuffer(request)
    const queued = new AbortController()
    const row = (text: string) => ({ ...input, text })
    const playing = buffer.load(input, id)
    const hidden = buffer.loadPanel(row('Hidden'), 'hidden', queued.signal)
    const visible = buffer.loadPanel(row('Visible'), 'visible', new AbortController().signal)
    await Promise.resolve()
    expect(request).toHaveBeenCalledOnce()
    queued.abort()
    first.resolve(translation)
    await playing
    await buffer.load(row('Next'), 'next')
    await Promise.all([visible, hidden])
    expect(request.mock.calls.map(([line]) => line.text)).toEqual(['Ready?', 'Next', 'Visible'])
  })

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
