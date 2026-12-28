import { useId, useLayoutEffect } from 'react'
import { useStore } from 'zustand'
import { useUiLanguage } from '../locales'
import type { Session } from '../session/session'
import { direction } from '../translation/model'
import { Icon } from './sidebar/Icon'

const ru = { word: 'Произнести слово', translation: 'Озвучить перевод', stop: 'Остановить озвучку' }
const en = { word: 'Pronounce word', translation: 'Read translation aloud', stop: 'Stop speech' }

type Props = {
  session: Session
  language: string
  text: string
  word?: boolean
}

export function Speak({ session, language, text, word }: Props) {
  const id = useId()
  const copy = useUiLanguage() === 'ru' ? ru : en
  const active = useStore(session.store, (state) => state.speaking === id)
  const pair = direction(language)
  const lang = word ? pair?.source : pair?.target
  useLayoutEffect(() => () => session.speech.stop(id), [session, id, text, lang])
  if (!lang || !text.trim()) return null
  const kind = word ? 'word' : 'translation'
  const label = active ? copy.stop : copy[kind]
  return (
    <button
      type="button"
      data-speak={kind}
      title={label}
      aria-label={label + ' — ' + text}
      aria-pressed={active}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (event.isTrusted) session.speech.toggle(id, text, lang)
      }}
    >
      <Icon name={active ? 'stop' : 'speaker'} filled={active} />
    </button>
  )
}
