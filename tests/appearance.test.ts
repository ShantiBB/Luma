import { describe, expect, it } from 'vitest'
import { exportSettings, importSettings } from '../src/library/backup-settings'
import { appearanceDefaults, appearanceRanges, defaults } from '../src/library/settings'

describe('subtitle appearance', () => {
  it('round-trips custom colors, typography and backgrounds independently of the theme', () => {
    const appearance = {
      ...appearanceDefaults,
      subtitleFont: 'Georgia' as const,
      subtitleWeight: 475,
      translationWeight: 825,
      subtitleColor: '#ff00AA',
      translationColor: '#fafafa',
      learnColor: '#cc6600',
      knownColor: '#119988',
      subtitleBackground: 'block' as const,
      subtitleBackgroundColor: '#020310',
      subtitleShadow: false,
      subtitleRadius: 16,
      subtitleLineGap: 9,
    }
    const saved = exportSettings({ ...defaults, ...appearance, uiTheme: 'light', dualSubtitles: true })
    const restored = importSettings(JSON.parse(JSON.stringify(saved)))
    expect(restored).toMatchObject(appearance)
    expect({ ...restored, ...appearanceDefaults }).toMatchObject({ uiTheme: 'light', dualSubtitles: true })
  })

  it('keeps older, partial appearance backups valid', () => {
    const old = { subtitleSize: 41, translationSize: 18, subtitleOpacity: 83, subtitleAutoScale: false }
    expect(importSettings(old)).toEqual(old)
  })

  it.each(Object.entries(appearanceRanges))('validates both ends of %s', (key, [min, max]) => {
    for (const value of [min, max]) expect(importSettings({ [key]: value })).toEqual({ [key]: value })
    for (const value of [min - 1, max + 1, min + 0.1, String(min)]) {
      expect(() => importSettings({ [key]: value })).toThrow('invalid-backup')
    }
  })

  it.each([
    { subtitleFont: 'inherit' },
    { subtitleBackground: 'image' },
    { subtitleShadow: 'false' },
    { subtitleColor: 'red' },
    { translationColor: '#ff1234ff' },
    { learnColor: '#123' },
    { knownColor: '#00zzff' },
    { subtitleBackgroundColor: 'url(https://example.com)' },
  ])('rejects invalid appearance values %j', (patch) => {
    expect(() => importSettings(patch)).toThrow('invalid-backup')
  })
})
