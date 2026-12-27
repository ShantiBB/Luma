import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useStore } from 'zustand'
import { useLabels } from '../locales'
import type { PlayerControls, PlayerTarget, PlatformAdapter } from '../platforms/adapter'
import type { Session } from '../session/session'
import { shortcutHint } from './shortcuts'
import css from './controls.css?inline'

export const isolatedEvents = [
  'click',
  'dblclick',
  'pointerdown',
  'pointerup',
  'mousedown',
  'mouseup',
  'keydown',
  'keyup',
  'touchstart',
  'touchend',
]

type Toggle = (enabled: boolean) => Promise<void>
const styles = new CSSStyleSheet()
styles.replaceSync(css)

function SiteButton({ enabled, toggle }: { enabled: boolean; toggle: Toggle }) {
  const t = useLabels()
  const [failed, setFailed] = useState(false)
  const label = enabled ? t.disableSite : t.enableSite
  return (
    <button
      type="button"
      title={failed ? t.error : label}
      aria-label={label}
      aria-pressed={enabled}
      onClick={(event) => {
        if (!event.isTrusted) return
        setFailed(false)
        void toggle(!enabled).catch(() => setFailed(true))
      }}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M4.25 5.3C4.25 3.8 5.7 3 7 3.7L19 10.3C20.45 11.1 20.45 12.9 19 13.7L7 20.3C5.7 21 4.25 20.2 4.25 18.7V14.6L9.25 12 4.25 9.4ZM9.25 12l6.3 3.5" />
      </svg>
      {failed && <span role="alert">{t.error}</span>}
    </button>
  )
}

function PhraseButton({ session, direction }: { session: Session; direction: 'previous' | 'next' }) {
  const t = useLabels()
  const previous = direction === 'previous'
  const loaded = useStore(session.store, (state) => state.rows.length > 0)
  const available = useStore(session.store, (state) => (previous ? state.canPrevious : state.canNext))
  const shortcut = useStore(session.store, (state) =>
    previous ? state.settings.previousHotkey : state.settings.nextHotkey,
  )
  if (!loaded) return null
  const label = previous ? t.previousPhrase : t.nextPhrase
  return (
    <button
      type="button"
      {...shortcutHint(label, shortcut)}
      aria-label={label}
      aria-disabled={!available}
      onClick={(event) => {
        if (event.isTrusted && available) session.stepPhrase(direction)
      }}
    >
      <svg
        viewBox="0 0 32 32"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path
          className="phrase-arrow"
          stroke="var(--light)"
          d={previous ? 'm10 10-6 6 6 6' : 'm22 10 6 6-6 6'}
        />
        <path className="phrase-lines" d={previous ? 'M15 12.5h12M15 19.5h8' : 'M5 12.5h12M5 19.5h8'} />
      </svg>
    </button>
  )
}

function control(name: keyof PlayerControls) {
  const host = document.createElement('luma-' + name)
  const shadow = host.attachShadow({ mode: 'open' })
  for (const type of isolatedEvents) shadow.addEventListener(type, (event) => event.stopPropagation())
  shadow.adoptedStyleSheets = [styles]
  const root = createRoot(shadow)
  return {
    host,
    render: root.render.bind(root),
    dispose() {
      root.unmount()
      host.remove()
    },
  }
}

export function mountControls(
  { player, layoutRoot }: PlayerTarget,
  place: NonNullable<PlatformAdapter['placeControls']>,
  toggle: Toggle,
) {
  const site = control('site')
  const previous = control('previous')
  const next = control('next')
  const layout = place(player, { site: site.host, previous: previous.host, next: next.host })
  let rendered: Session | null | undefined
  return {
    player,
    layoutRoot,
    sync(session: Session | null) {
      if (rendered !== session) {
        rendered = session
        site.render(<SiteButton enabled={!!session} toggle={toggle} />)
        previous.render(session && <PhraseButton session={session} direction="previous" />)
        next.render(session && <PhraseButton session={session} direction="next" />)
      }
      layout.sync(!!session?.seekable && session.store.getState().settings.showPhraseButtons)
    },
    dispose() {
      layout.dispose()
      site.dispose()
      previous.dispose()
      next.dispose()
    },
  }
}
