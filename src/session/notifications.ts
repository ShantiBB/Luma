import type { Settings } from '../library/settings'
import type { SpeechError } from '../playback/speech'
import type { Input, Result, Source } from '../translation/model'

type Code =
  | 'quotaBackup' | 'backup' | 'restored' | 'invalidKey' | 'translationFailed' | 'offline'
  | 'subtitlesFailed' | 'playbackFailed' | 'unavailable' | 'copied' | 'failed'
  | 'saveFailed' | 'space' | SpeechError
export type Notice = { code: Code; provider?: Source; critical: boolean }

export function createNotifications(settings: Settings, publish: (items: Notice[]) => void) {
  let disposed = false
  const visible = new Map<Code, Notice>()
  const timers = new Map<Code, ReturnType<typeof setTimeout>>()
  // The incident outlives its four-second message. Cache hits are not a health check.
  const incidents = { line: new Set<Code>(), word: new Set<Code>() }
  let cacheFull = false

  function dismiss(code: Code) {
    clearTimeout(timers.get(code))
    timers.delete(code)
    if (visible.delete(code)) publish([...visible.values()])
  }

  function show(code: Code, provider?: Source) {
    const critical = !['backup', 'quotaBackup', 'restored', 'copied'].includes(code)
    if (disposed || visible.has(code) || (!critical && !settings.infoNotifications)) return
    visible.set(code, { code, provider, critical })
    timers.set(code, setTimeout(() => dismiss(code), 4000))
    publish([...visible.values()])
  }

  function translation(kind: Input['kind'], result: Result) {
    const active = incidents[kind]
    function once(code: Code) {
      if (!active.has(code)) show(code, 'text' in result ? result.provider : undefined)
      active.add(code)
    }
    const error = 'error' in result ? result.error : undefined
    if (error === 'disabled') return
    const live = 'text' in result && !result.cached && !['openRussian', 'freedict'].includes(result.provider)
    if (result.storageFull && !cacheFull) show('space')
    if (result.storageFull || live) cacheFull = !!result.storageFull
    if (error === 'storage') {
      if (!result.storageFull) show('unavailable')
      return
    }
    const invalid = [error, result.primaryError].some((reason) => reason === 'denied' || reason === 'missing-key')
    if (invalid) once('invalidKey')
    if ('error' in result) {
      if (invalid) return
      if (error === 'offline') once('offline')
      else if (['rate', 'quota', 'temporary', 'chrome-unavailable', 'no-page'].includes(result.error))
        once('translationFailed')
      return
    }
    if (result.primaryError) {
      if (kind === 'line' && result.primaryError !== 'offline')
        once(result.primaryError === 'quota' ? 'quotaBackup' : 'backup')
    } else if (live && active.size) {
      active.clear()
      if (kind === 'line') show('restored', result.provider)
    }
  }
  return {
    show,
    translation,
    configure(next: Settings) {
      if (next.translator !== settings.translator) incidents.line.clear()
      if (next.wordTranslator !== settings.wordTranslator || next.translator !== settings.translator)
        incidents.word.clear()
      settings = next
      if (!settings.infoNotifications) {
        for (const item of visible.values()) if (!item.critical) dismiss(item.code)
      }
    },
    dispose() {
      disposed = true
      for (const timer of timers.values()) clearTimeout(timer)
      timers.clear()
      visible.clear()
    },
  }
}
