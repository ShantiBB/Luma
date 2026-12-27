import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useProviderNames, useTranslationLabels } from '../../locales'
import type { Failure, KeyCommand, KeyStatus, KeyProvider } from '../../translation/model'

type Reply = { status: KeyStatus } | { ok: true } | { error: Failure }

async function send(command: KeyCommand): Promise<Reply> {
  try {
    return (await chrome.runtime.sendMessage(command)) ?? { error: 'storage' }
  } catch {
    return { error: 'storage' }
  }
}

export function useKeyStatus(revision?: string) {
  const [status, setStatus] = useState<KeyStatus | null>()
  useEffect(() => {
    if (revision === undefined) return
    let active = true
    void send({ type: 'vault:status' }).then((reply) => {
      if (active) setStatus('status' in reply ? reply.status : null)
    })
    return () => {
      active = false
    }
  }, [revision])
  return { status, setStatus }
}

type Props = {
  provider: KeyProvider
  saved: boolean
  onChange: (status: KeyStatus) => void
}

export function ProviderKey({ provider, saved, onChange }: Props) {
  const t = useTranslationLabels()
  const providerNames = useProviderNames()
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<Failure>()
  const [verified, setVerified] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const name = providerNames[provider]
  const masked = saved && !editing
  const failures: Partial<Record<Failure, string>> = {
    'missing-key': t.missing,
    storage: t.storage,
    denied: t.denied,
    rate: t.rate,
    quota: t.quota,
    offline: t.offline,
  }

  function edit(value: boolean) {
    setError(undefined)
    setVerified(false)
    setEditing(value)
  }

  async function run(command: KeyCommand) {
    if (busy) return
    setBusy(true)
    setError(undefined)
    setVerified(false)
    const result = await send(command)
    setBusy(false)
    if ('error' in result) return setError(result.error)
    if ('ok' in result) return setVerified(true)
    if (input.current) input.current.value = ''
    setEditing(false)
    onChange(result.status)
  }

  function save(event: FormEvent) {
    event.preventDefault()
    const key = input.current?.value.trim()
    if (!key) return setError('missing-key')
    void run({ type: 'vault:save', provider, key })
  }

  return (
    <div className="provider-key" data-testid={'key-' + provider}>
      <form autoComplete="off" onSubmit={save} className="key-row">
        <span>{t.apiKey}</span>
        <div className="key-field">
          {masked ? (
            <>
              <span className="key-mask" data-testid={'masked-' + provider} role="img" aria-label={t.saved}>
                ••••••••••••
              </span>
              <button
                type="button"
                data-testid={'edit-' + provider}
                aria-label={t.edit + ' · ' + name}
                title={t.edit}
                disabled={busy}
                onClick={() => edit(true)}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m15 5 4 4M4 20l4.6-.9L20 7.7a2.8 2.8 0 0 0-4-4L4.9 15.1 4 20Z" />
                </svg>
              </button>
            </>
          ) : (
            <>
              <input
                ref={input}
                type="password"
                data-testid={provider + '-key'}
                aria-label={t.apiKey + ' · ' + name}
                autoComplete="off"
                autoFocus={editing}
                spellCheck={false}
                placeholder={saved ? t.replaceKey : t.enterKey}
                disabled={busy}
                onKeyDown={(event) => {
                  if (editing && event.key === 'Escape') {
                    event.preventDefault()
                    edit(false)
                  }
                }}
              />
              {editing && (
                <button
                  type="button"
                  title={t.cancel}
                  aria-label={t.cancel}
                  disabled={busy}
                  data-testid={'cancel-' + provider}
                  onClick={() => edit(false)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m6 6 12 12M6 18 18 6" />
                  </svg>
                </button>
              )}
              <button
                className="save-key"
                type="submit"
                data-testid={'save-' + provider}
                aria-label={t.save + ' · ' + name}
                title={t.save}
                disabled={busy}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="m5 12 4.5 4.5L19 7" />
                </svg>
              </button>
            </>
          )}
        </div>
      </form>
      {editing && (
        <button
          type="button"
          className="remove-key"
          data-testid={'remove-' + provider}
          disabled={busy}
          onClick={() => {
            if (window.confirm(t.confirmRemove.replace('{provider}', name)))
              void run({ type: 'vault:remove', provider })
          }}
        >
          {t.remove}
        </button>
      )}
      {provider === 'google' && <small className="warning">{t.billing}</small>}
      {provider === 'yandex' && (
        <>
          {!masked && <small>{t.yandexKey}</small>}
          <small className="warning">{t.yandexBilling}</small>
          {masked && (
            <>
              <button
                type="button"
                className="test-key"
                data-testid="test-yandex"
                disabled={busy}
                aria-describedby="test-hint"
                onClick={() => run({ type: 'vault:test-yandex' })}
              >
                {t.testYandex}
              </button>
              <small id="test-hint">{t.testHint}</small>
            </>
          )}
        </>
      )}
      {error && <small role="alert">{failures[error] ?? t.testFailed}</small>}
      {verified && <small role="status">{t.testSuccess}</small>}
    </div>
  )
}

export function ClearCache() {
  const t = useTranslationLabels()
  const [result, setResult] = useState<'busy' | 'done' | 'failed'>()
  return (
    <div className="clear-cache">
      <button
        type="button"
        data-testid="clear-cache"
        disabled={result === 'busy'}
        onClick={async () => {
          setResult('busy')
          const reply = await send({ type: 'vault:clear-cache' })
          setResult('error' in reply ? 'failed' : 'done')
        }}
      >
        {t.clear}
      </button>
      {result === 'done' && (
        <small data-testid="cache-status" role="status">
          {t.cleared}
        </small>
      )}
      {result === 'failed' && <small role="alert">{t.storage}</small>}
    </div>
  )
}
