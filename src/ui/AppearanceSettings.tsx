import type { ReactNode } from 'react'
import {
  appearanceDefaults,
  appearanceRanges,
  subtitleBackgrounds,
  subtitleFonts,
  type Settings,
} from '../library/settings'
import { useUiLanguage } from '../locales'
import { NumberSetting } from './NumberSetting'

const ru = {
  subtitleFont: 'Шрифт',
  subtitleAutoScale: 'Автомасштабирование',
  scaled: 'Размеры указаны для видео высотой 720 px.',
  fixed: 'Размеры сохраняются и в полноэкранном режиме.',
  subtitleSize: 'Размер оригинала',
  translationSize: 'Размер перевода',
  subtitleWeight: 'Жирность оригинала',
  translationWeight: 'Жирность перевода',
  subtitleShadow: 'Тень текста',
  subtitleLineGap: 'Между строками',
  colors: 'Цвета текста',
  subtitleColor: 'Оригинал',
  translationColor: 'Перевод',
  learnColor: 'Изучаю',
  knownColor: 'Изучено',
  background: 'Фон',
  subtitleBackground: 'Режим фона',
  line: 'По ширине каждой строки',
  block: 'Единый фон',
  none: 'Без фона',
  subtitleBackgroundColor: 'Цвет фона',
  subtitleOpacity: 'Непрозрачность фона',
  subtitleRadius: 'Скругление',
  position: 'Положение',
  subtitleLocked: 'Блокировать перетаскивание',
  subtitleBottom: 'Отступ снизу',
  drag: 'Перемещайте субтитры за верхнюю полоску. Для изменения размера потяните за правый верхний уголок.',
  resetOne: 'Сбросить параметр «{name}»',
  reset: 'Восстановить стандартное оформление',
}
const en: typeof ru = {
  subtitleFont: 'Font',
  subtitleAutoScale: 'Auto-scale',
  scaled: 'Sizes are based on a video height of 720 px.',
  fixed: 'Sizes stay fixed even in fullscreen.',
  subtitleSize: 'Original size',
  translationSize: 'Translation size',
  subtitleWeight: 'Original weight',
  translationWeight: 'Translation weight',
  subtitleShadow: 'Text shadow',
  subtitleLineGap: 'Line spacing',
  colors: 'Text colors',
  subtitleColor: 'Original',
  translationColor: 'Translation',
  learnColor: 'Learning',
  knownColor: 'Learned',
  background: 'Background',
  subtitleBackground: 'Background mode',
  line: 'Fit each line',
  block: 'Single block',
  none: 'No background',
  subtitleBackgroundColor: 'Background color',
  subtitleOpacity: 'Background opacity',
  subtitleRadius: 'Corner radius',
  position: 'Position',
  subtitleLocked: 'Lock dragging',
  subtitleBottom: 'Bottom offset',
  drag: 'Drag the top bar to move subtitles up or down. Drag the top-right corner to resize.',
  resetOne: 'Reset {name}',
  reset: 'Restore default appearance',
}

type Props = {
  settings: Settings
  save: (patch: Partial<Settings>) => void
}

export function AppearanceSettings({ settings, save }: Props) {
  const text = useUiLanguage() === 'ru' ? ru : en
  function field(name: keyof typeof appearanceDefaults, control: ReactNode) {
    const title = text.resetOne.replace('{name}', text[name])
    return (
      <div className="appearance-field">
        {control}
        <button
          type="button"
          data-reset-setting={name}
          aria-label={title}
          title={title}
          disabled={settings[name] === appearanceDefaults[name]}
          onClick={(event) => {
            if (event.isTrusted) save({ [name]: appearanceDefaults[name] })
          }}
        >
          <svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor"
            strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M3 3v5h5M3.3 8a7 7 0 1 1 .8 5.7" />
          </svg>
        </button>
      </div>
    )
  }
  function toggle(name: 'subtitleAutoScale' | 'subtitleLocked' | 'subtitleShadow') {
    return field(name,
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
      </label>,
    )
  }
  function number(name: keyof typeof appearanceRanges, unit = 'px') {
    const [min, max] = appearanceRanges[name]
    return field(name,
      <NumberSetting name={name} label={text[name]} min={min} max={max} unit={unit} settings={settings} save={save} />,
    )
  }
  function percent(name: 'subtitleBottom' | 'subtitleOpacity') {
    const [min, max] = appearanceRanges[name]
    const value = settings[name]
    return field(name,
      <label className="appearance-percent">
        {text[name]}
        <span aria-hidden="true">{value}%</span>
        <input
          type="range"
          data-setting={name}
          min={min}
          max={max}
          value={value}
          aria-valuetext={value + '%'}
          onChange={(e) => {
            const next = e.currentTarget.valueAsNumber
            if (e.isTrusted && next !== value) save({ [name]: next })
          }}
        />
      </label>,
    )
  }
  function color(name: 'subtitleColor' | 'translationColor' | 'learnColor' | 'knownColor' | 'subtitleBackgroundColor') {
    return field(name,
      <label>
        {text[name]}
        <span className="appearance-swatch">
          <span aria-hidden="true">{settings[name]}</span>
          <input
            type="color"
            data-setting={name}
            value={settings[name]}
            onChange={(e) => {
              if (e.isTrusted) save({ [name]: e.currentTarget.value })
            }}
          />
        </span>
      </label>,
    )
  }

  return (
    <div className="luma-appearance">
      {field('subtitleFont',
        <label>
          {text.subtitleFont}
          <select
            data-setting="subtitleFont"
            value={settings.subtitleFont}
            onChange={(e) => {
              if (e.isTrusted) save({ subtitleFont: e.currentTarget.value as Settings['subtitleFont'] })
            }}
          >
            {subtitleFonts.map((font) => <option key={font}>{font}</option>)}
          </select>
        </label>,
      )}
      {toggle('subtitleAutoScale')}
      <small>{settings.subtitleAutoScale ? text.scaled : text.fixed}</small>
      {number('subtitleSize')}
      {number('translationSize')}
      {number('subtitleWeight', '')}
      {number('translationWeight', '')}
      {number('subtitleLineGap')}
      {toggle('subtitleShadow')}
      <h4>{text.colors}</h4>
      {color('subtitleColor')}
      {color('translationColor')}
      {color('learnColor')}
      {color('knownColor')}
      <h4>{text.background}</h4>
      {field('subtitleBackground',
        <label>
          <select
            aria-label={text.subtitleBackground}
            data-setting="subtitleBackground"
            value={settings.subtitleBackground}
            onChange={(e) => {
              if (e.isTrusted) save({ subtitleBackground: e.currentTarget.value as Settings['subtitleBackground'] })
            }}
          >
            {subtitleBackgrounds.map((mode) => <option key={mode} value={mode}>{text[mode]}</option>)}
          </select>
        </label>,
      )}
      {color('subtitleBackgroundColor')}
      {percent('subtitleOpacity')}
      {number('subtitleRadius')}
      <h4>{text.position}</h4>
      {toggle('subtitleLocked')}
      {!settings.subtitleLocked && <small>{text.drag}</small>}
      {percent('subtitleBottom')}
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
