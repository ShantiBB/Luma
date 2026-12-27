import { useEffect, useLayoutEffect } from 'react'
import { useStore } from 'zustand'
import type { Session } from '../session/session'
import { upcomingLines } from '../subtitles/timeline'
import { lookupId } from '../translation/lookup'
import { useLabels } from '../locales'
import { Sidebar } from './sidebar/Sidebar'
import { Translation } from './Translation'
import { shortcutHint } from './shortcuts'
import { CaptionFrame } from './CaptionFrame'

interface Props {
  session: Session
  setCaptions: (visible: boolean) => void
}

export function Player({ session, setCaptions }: Props) {
  const t = useLabels()
  const { active, error, phrases, saving, language, rows, panelCue, settings, preview } = useStore(
    session.store,
  )
  const visible = active.length > 0
  const gap = visible ? undefined : panelCue
  // Only translation settings should invalidate lookahead after a failed lookup.
  const translationKey = lookupId({ kind: 'line', text: '', language }, settings)
  useEffect(() => {
    if (!settings.dualSubtitles || !language || !rows.length) return
    let cancelled = false
    async function prepare() {
      const next = upcomingLines(rows, session.positionMs(), 3)
      // Join the current request first. A seek or mode change drops the
      // remaining work without aborting a request shared with the sidebar.
      for (const line of [...active.map((cue) => cue.text), ...next]) {
        if (cancelled) return
        const input = { kind: 'line' as const, text: line, language }
        const result = await session.lines.load(input, lookupId(input, settings))
        if ('error' in result && result.error !== 'too-long') return
      }
    }
    void prepare()
    return () => {
      cancelled = true
    }
  }, [session, active, rows, gap, language, settings.dualSubtitles, translationKey])
  useLayoutEffect(() => {
    // Removing a hovered line in a gap does not fire pointerleave on that line.
    if (!visible) session.hover(null)
    setCaptions(visible)
    return () => setCaptions(false)
  }, [visible, setCaptions, session])

  return (
    <>
      <CaptionFrame session={session} active={active} preview={preview} settings={settings}>
        {(cue) => {
          const saved = phrases.some((row) => row.startMs === cue.startMs && row.endMs === cue.endMs)
          const label = saved ? t.removePhrase : t.savePhrase
          return (
            <>
              {session.seekable && (
                <button
                  data-replay=""
                  aria-label={t.repeatPhrase}
                  {...shortcutHint(t.repeatPhrase, settings.repeatHotkey)}
                  onClick={() => session.replay(cue, 'overlay')}
                >
                  <svg viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
                    <circle cx="9" cy="9" r="9" />
                    <path d="M7 4.5 13 9 7 13.5Z" fill="#100b14" />
                  </svg>
                </button>
              )}
              <Translation
                key={language}
                cue={cue}
                session={session}
                language={language}
                text={cue.text}
              />
              <button
                data-star=""
                title={label}
                aria-label={label}
                aria-pressed={saved}
                disabled={saving || cue.endMs === null}
                onClick={(event) => {
                  if (event.isTrusted) void session.togglePhrase(cue)
                }}
              >
                <svg
                  aria-hidden="true"
                  viewBox="0 0 24 24"
                  fill={saved ? 'currentColor' : 'none'}
                  stroke="currentColor"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth="1.9"
                >
                  <path d="M12 2.4 15 8.6 22 9.6 17 14.5 18.2 21.5 12 18.2 5.8 21.5 7 14.5 2 9.6 9 8.6Z" />
                </svg>
              </button>
            </>
          )
        }}
      </CaptionFrame>
      <Sidebar session={session} />
      {error && (
        <div className="luma-error" role="status">
          {t[error]}
        </div>
      )}
    </>
  )
}
