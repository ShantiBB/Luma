import type { Direction } from '../translation/model'

export type SpeechError = 'noEnglishVoice' | 'noRussianVoice' | 'speechFailed'
export type SpeechChange = (id: string | null, error?: SpeechError) => void

// Each player has one active button. Switching buttons must not resume the
// video between utterances, even if Chrome delivers the old error event late.
export function createSpeech(changed: SpeechChange) {
  let current: { id: string; cancel: () => void } | undefined

  function stop(id?: string) {
    if (!current || (id !== undefined && id !== current.id)) return
    current.cancel()
    changed(null)
  }

  function toggle(id: string, text: string, language: Direction['source']) {
    if (current?.id === id) return stop()
    current?.cancel()
    const synth = globalThis.speechSynthesis
    const busy = () => synth.speaking || synth.pending || synth.paused
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined' || busy()) {
      changed(null, 'speechFailed')
      return
    }

    let utterance: SpeechSynthesisUtterance | undefined
    let timer: ReturnType<typeof setTimeout>
    const missing = language === 'ru' ? 'noRussianVoice' : 'noEnglishVoice'
    function clear() {
      current = undefined
      clearTimeout(timer)
      synth.removeEventListener('voiceschanged', start)
    }
    function cancel() {
      clear()
      // cancel() affects the document's queue. Leave it alone while waiting for voices.
      if (utterance) synth.cancel()
    }
    function finish(error?: SpeechError) {
      if (current?.cancel !== cancel) return
      clear()
      changed(null, error)
    }
    function start() {
      if (current?.cancel !== cancel || utterance) return
      try {
        const voices = synth
          .getVoices()
          .filter((v) => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === language)
        const voice = voices.find((v) => v.default) ?? voices[0]
        if (!voice) return
        if (busy()) return finish('speechFailed')
        synth.removeEventListener('voiceschanged', start)
        clearTimeout(timer)
        utterance = new SpeechSynthesisUtterance(text)
        utterance.lang = voice.lang
        utterance.voice = voice
        utterance.onend = () => finish()
        utterance.onerror = () => finish('speechFailed')
        // A failed system voice may never send an end or error event.
        timer = setTimeout(() => {
          cancel()
          changed(null, 'speechFailed')
        }, 10_000 + text.length * 200)
        synth.speak(utterance)
      } catch {
        finish('speechFailed')
      }
    }
    current = { id, cancel }
    changed(id)
    // Chrome can populate its voice list asynchronously on first use.
    synth.addEventListener('voiceschanged', start)
    timer = setTimeout(() => finish(missing), 1500)
    start()
  }

  return {
    toggle,
    stop,
    get active() {
      return !!current
    },
  }
}
