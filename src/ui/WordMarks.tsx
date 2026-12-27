import { useEffect, useMemo, useState } from 'react'
import { readMarks, setMark, updateExample, wordKey, type WordStatus } from '../library/marks'
import { useUiLanguage } from '../locales'
import type { Cue } from '../subtitles/timeline'
import { splitWords } from '../vocabulary/words'
import { direction } from '../translation/model'

const ru = {
  learn: 'Изучаю',
  known: 'Изучено',
  clear: 'Удалить слово и его примеры',
  save: 'Сохранить пример',
  saved: '✓ Пример сохранён',
  error: 'Не удалось сохранить изменения.',
}
const en: typeof ru = {
  learn: 'Learning',
  known: 'Learned',
  clear: 'Remove word and its examples',
  save: 'Save example',
  saved: '✓ Example saved',
  error: 'Could not save changes.',
}
const useCopy = () => (useUiLanguage() === 'ru' ? ru : en)

export function useMarkedWords(text: string, language: string, wordMarksRevision: number) {
  const tokens = useMemo(() => splitWords(text), [text])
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

type Props = {
  word: string
  language: string
  status?: WordStatus
  videoId?: string
  cue?: Cue
  translation?: string
  exampleTranslation?: string
  wordMarksRevision?: number
}

export function WordMarks({
  word,
  language,
  status,
  videoId,
  cue,
  translation,
  exampleTranslation,
  wordMarksRevision,
}: Props) {
  const copy = useCopy()
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<boolean>()
  const example = useMemo(
    () => (videoId && cue ? { videoId, cue, translation: exampleTranslation } : undefined),
    [videoId, cue?.text, cue?.startMs, cue?.endMs, exampleTranslation],
  )
  useEffect(() => {
    setSaved(undefined)
    if (!status || !example || !direction(language) || word.length > 256 || !chrome.runtime?.id) return
    let active = true
    updateExample(language, word, 'sync', example, translation)
      .then((exists) => {
        if (active) setSaved(exists)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [word, language, status, example, translation, wordMarksRevision])

  if (!direction(language) || word.length > 256) return null

  async function save(value: WordStatus | 'example') {
    setSaving(true)
    setFailed(false)
    try {
      if (value === 'example') {
        if (example) setSaved(await updateExample(language, word, 'save', example, translation))
      } else {
        await setMark(language, word, status === value ? null : value, { translation, example })
      }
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
              if (event.isTrusted) void save(value)
            }}
          >
            {copy[value]}
          </button>
        ))}
      </div>
      {status && example && saved !== undefined && (
        <button
          className="luma-more"
          data-save-example=""
          disabled={saving || saved}
          onClick={(event) => {
            if (event.isTrusted) void save('example')
          }}
        >
          {saved ? copy.saved : copy.save}
        </button>
      )}
      {failed && <small role="alert">{copy.error}</small>}
    </>
  )
}
