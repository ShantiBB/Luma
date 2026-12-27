import { useState } from 'react'
import type { appearanceRanges, Settings } from '../library/settings'

type Props = {
  settings: Settings
  save: (patch: Partial<Settings>) => void
  name: keyof typeof appearanceRanges | 'hoverDelayMs' | 'resumeMs'
  label: string
  unit: string
  min: number
  max: number
  testId?: string
}

export function NumberSetting({ name, label, unit, min, max, testId, settings, save }: Props) {
  const [draft, setDraft] = useState<string>()
  return (
    <label>
      {label}
      <span className="setting-number">
        <input
          type="number"
          inputMode="numeric"
          data-setting={name}
          data-testid={testId}
          min={min}
          max={max}
          value={draft ?? settings[name]}
          onChange={(e) => {
            if (!e.isTrusted) return
            const { value, valueAsNumber, validity } = e.currentTarget
            setDraft(value)
            // A first digit can be below the minimum while typing a multi-digit value.
            if (value && validity.valid && valueAsNumber !== settings[name]) save({ [name]: valueAsNumber })
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
          }}
          onBlur={(e) => {
            const { valueAsNumber, validity } = e.currentTarget
            if (draft && !validity.valid && Number.isFinite(valueAsNumber)) {
              const next = Math.max(min, Math.min(max, Math.round(valueAsNumber)))
              if (next !== settings[name]) save({ [name]: next })
            }
            setDraft(undefined)
          }}
        />
        {unit}
      </span>
    </label>
  )
}
