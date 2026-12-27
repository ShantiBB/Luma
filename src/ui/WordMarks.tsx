import { useEffect, useMemo, useState } from 'react'
import { readMarks, setMark, wordKey, type WordStatus } from '../library/marks'
import { language as locale } from '../locales'
import { direction } from '../translation/model'

const copy =
  locale === 'ru'
    ? { learn: 'Изучаю', known: 'Изучено', clear: 'Снять отметку', error: 'Не удалось сохранить отметку.' }
    : { learn: 'Learning', known: 'Learned', clear: 'Remove highlight', error: 'Could not save highlight.' }

export function useMarkedWords(text: string, language: string, wordMarksRevision: number) {
  const tokens = useMemo(() => text.split(/(\p{L}[\p{L}\p{M}]*(?:['‘’-]\p{L}[\p{L}\p{M}]*)*)/gu), [text])
  const [marks, setMarks] = useState(() => new Map<string, WordStatus>())
  useEffect(() => {
    if (!direction(language) || !chrome.runtime?.id) return
    const words = [...new Set(tokens.filter((token, i) => i % 2 === 1 && token.length <= 256))]
    if (!words.length) return
    let active = true
    async function refresh() {
      try {
        const next = await readMarks(language, words)
        if (active) setMarks(next)
      } catch {
        // A temporary storage error must not interrupt captions.
      }
    }
    void refresh()
    return () => {
      active = false
    }
  }, [tokens, language, wordMarksRevision])
  return { tokens, statusFor: (word: string) => marks.get(wordKey(word)) }
}

type Props = { word: string; language: string; status?: WordStatus }

export function WordMarks({ word, language, status }: Props) {
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  if (!direction(language) || word.length > 256) return null

  async function toggle(value: WordStatus) {
    setSaving(true)
    setFailed(false)
    try {
      await setMark(language, word, status === value ? null : value)
    } catch {
      setFailed(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <div className="luma-marks">
        {(['learn', 'known'] as const).map((value) => (
          <button
            key={value}
            data-status={value}
            disabled={saving}
            aria-pressed={status === value}
            title={status === value ? copy.clear : copy[value]}
            onClick={(event) => {
              if (event.isTrusted) void toggle(value)
            }}
          >
            {copy[value]}
          </button>
        ))}
      </div>
      {failed && <small role="alert">{copy.error}</small>}
    </>
  )
}
