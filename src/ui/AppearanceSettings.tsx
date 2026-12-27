import { appearanceDefaults, type Settings } from '../library/settings'
import { useUiLanguage } from '../locales'
import { NumberSetting } from './NumberSetting'

const ru = {
  subtitleAutoScale: 'Автомасштабирование',
  scaled: 'Размеры указаны для видео высотой 720 px.',
  fixed: 'Размеры сохраняются и в полноэкранном режиме.',
  subtitleSize: 'Оригинал',
  translationSize: 'Перевод',
  subtitleLocked: 'Блокировать перетаскивание',
  subtitleBottom: 'Отступ снизу',
  subtitleOpacity: 'Непрозрачность фона',
  drag: 'Перемещайте субтитры за верхнюю полоску. Для изменения размера потяните за правый верхний уголок.',
  reset: 'Сбросить оформление',
}
const en: typeof ru = {
  subtitleAutoScale: 'Auto-scale',
  scaled: 'Sizes are based on a video height of 720 px.',
  fixed: 'Sizes stay fixed even in fullscreen.',
  subtitleSize: 'Original',
  translationSize: 'Translation',
  subtitleLocked: 'Lock dragging',
  subtitleBottom: 'Bottom offset',
  subtitleOpacity: 'Background opacity',
  drag: 'Drag the top bar to move subtitles up or down. Drag the top-right corner to resize.',
  reset: 'Reset appearance',
}
const useCopy = () => (useUiLanguage() === 'ru' ? ru : en)

type Props = {
  settings: Settings
  save: (patch: Partial<Settings>) => void
}

function PercentField({ name, settings, save }: Props & { name: 'subtitleBottom' | 'subtitleOpacity' }) {
  const text = useCopy()
  const position = name === 'subtitleBottom'
  const value = settings[name]
  return (
    <label className="appearance-percent">
      {text[name]}
      <span aria-hidden="true">{value}%</span>
      <input
        type="range"
        data-setting={name}
        min={0}
        max={position ? 90 : 100}
        value={value}
        aria-valuetext={value + '%'}
        onChange={(e) => {
          const next = e.currentTarget.valueAsNumber
          if (e.isTrusted && next !== value) save({ [name]: next })
        }}
      />
    </label>
  )
}

export function AppearanceSettings({ settings, save }: Props) {
  const text = useCopy()
  function toggle(name: 'subtitleAutoScale' | 'subtitleLocked') {
    return (
      <label>
        {text[name]}
        <input
          type="checkbox"
          data-setting={name}
          checked={settings[name]}
          onChange={(e) => {
            if (e.isTrusted) save({ [name]: e.currentTarget.checked })
          }}
        />
      </label>
    )
  }
  return (
    <div className="luma-appearance">
      {toggle('subtitleAutoScale')}
      <small>{settings.subtitleAutoScale ? text.scaled : text.fixed}</small>
      <div className="appearance-sizes">
        <NumberSetting
          name="subtitleSize"
          label={text.subtitleSize}
          min={12}
          max={96}
          unit="px"
          settings={settings}
          save={save}
        />
        <NumberSetting
          name="translationSize"
          label={text.translationSize}
          min={10}
          max={96}
          unit="px"
          settings={settings}
          save={save}
        />
      </div>
      {toggle('subtitleLocked')}
      {!settings.subtitleLocked && <small>{text.drag}</small>}
      <PercentField name="subtitleBottom" settings={settings} save={save} />
      <PercentField name="subtitleOpacity" settings={settings} save={save} />
      <button
        type="button"
        data-reset-appearance=""
        onClick={(e) => {
          if (e.isTrusted) save(appearanceDefaults)
        }}
      >
        {text.reset}
      </button>
    </div>
  )
}
