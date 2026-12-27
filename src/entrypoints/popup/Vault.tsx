import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { Settings } from '../../library/settings'
import { translationLabels as t } from '../../locales'

type Status = { configured: boolean; unlocked: boolean; deepl: boolean; google: boolean; yandex?: boolean }
type Command =
  | { type: 'vault:status' | 'vault:lock' | 'vault:reset' | 'vault:clear-cache' }
  | { type: 'vault:unlock'; password: string }
  | { type: 'vault:save'; password: string; keys: { deepl?: string; google?: string } }
type Result = { status: Status } | { error: 'password' | 'missing-key' | 'storage' }
const failures = { password: t.invalid, 'missing-key': t.missing, storage: t.storage }

export function Vault({ translator, fallback }: { translator: Settings['translator']; fallback: boolean }) {
  const [status, setStatus] = useState<Status>()
  const [expanded, setExpanded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const master = useRef<HTMLInputElement>(null)
  const deepl = useRef<HTMLInputElement>(null)
  const google = useRef<HTMLInputElement>(null)
  const usesGoogle = translator === 'google' || fallback

  async function send(command: Command) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result: Result = await chrome.runtime.sendMessage(command)
      if ('error' in result) {
        setError(failures[result.error])
        return
      }
      setStatus(result.status)
      if (command.type === 'vault:clear-cache') setNotice(t.cleared)
      else {
        master.current?.form?.reset()
        if (command.type === 'vault:save') setNotice(t.updated)
      }
    } catch {
      setError(t.storage)
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void send({ type: 'vault:status' })
  }, [])
  useEffect(() => {
    if (expanded) panel.current?.scrollIntoView({ block: 'nearest' })
  }, [expanded])

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!master.current || busy) return
    setNotice('')
    const password = master.current.value
    if (!password) return setError(t.invalid)
    const button = (event.nativeEvent as SubmitEvent).submitter
    if (button?.getAttribute('value') === 'unlock') {
      void send({ type: 'vault:unlock', password })
      return
    }
    const keys: { deepl?: string; google?: string } = {}
    if (deepl.current?.value.trim()) keys.deepl = deepl.current.value.trim()
    if (google.current?.value.trim()) keys.google = google.current.value.trim()
    if (!keys.deepl && !keys.google) return setError(t.missing)
    void send({ type: 'vault:save', password, keys })
  }

  return (
    <div className="vault" ref={panel}>
      <button
        data-testid="vault"
        aria-expanded={expanded}
        aria-controls="keys"
        onClick={() => {
          setExpanded(!expanded)
          setNotice('')
          setError('')
          if (!expanded && !status && !busy) void send({ type: 'vault:status' })
        }}
      >
        {t.keys}
        <span>{status && (!status.configured ? t.noKeys : status.unlocked ? t.unlocked : t.locked)}</span>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.7" />
        </svg>
      </button>
      {status && !status.configured && <p>{t.manual}</p>}
      {status?.unlocked && !status[translator] && <p className="warning">{t.noPrimary}</p>}
      {usesGoogle && <p className="warning">{t.billing}</p>}
      {expanded && status && (
        <form id="keys" autoComplete="off" onSubmit={submit}>
          <fieldset disabled={busy}>
            {status.unlocked && (
              <button type="button" data-testid="lock" onClick={() => send({ type: 'vault:lock' })}>
                {t.lock}
              </button>
            )}
            <label>
              {status.configured ? t.password : t.create}
              <input ref={master} data-testid="master" type="password" autoComplete="off" required />
            </label>
            {!status.unlocked && <small>{t.pending}</small>}
            {status.configured && !status.unlocked && (
              <button type="submit" value="unlock" data-testid="unlock" className="primary">
                {t.unlock}
              </button>
            )}
            <label>
              DeepL API Developer / Free
              <input
                ref={deepl}
                data-testid="deepl-key"
                type="password"
                autoComplete="off"
                placeholder={status.deepl ? t.saved : ''}
              />
            </label>
            <label>
              Google Cloud Translation Basic
              <input
                ref={google}
                data-testid="google-key"
                type="password"
                autoComplete="off"
                placeholder={status.google ? t.saved : ''}
              />
            </label>
            {status.configured && <small>{t.edit}</small>}
            {!usesGoogle && <small className="warning">{t.billing}</small>}
            <button type="submit" value="save" data-testid="save-keys" className="primary">
              {t.save}
            </button>
            <button
              type="button"
              data-testid="clear-cache"
              onClick={() => send({ type: 'vault:clear-cache' })}
            >
              {t.clear}
            </button>
            {status.configured && (
              <button
                type="button"
                className="danger"
                data-testid="reset"
                onClick={() => {
                  if (window.confirm(t.confirm)) void send({ type: 'vault:reset' })
                }}
              >
                {t.reset}
              </button>
            )}
          </fieldset>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
    </div>
  )
}
