import type { CSSProperties, ReactNode, Ref } from 'react'
import type { Settings } from '../library/settings'
import { splitWords } from '../vocabulary/words'
import { usePanelText } from './sidebar/labels'

const fonts: Record<Settings['subtitleFont'], string> = {
  Roboto: '"Luma Roboto", Arial, sans-serif',
  Arial: 'Arial, sans-serif',
  Verdana: 'Verdana, sans-serif',
  Georgia: 'Georgia, serif',
  'Courier New': '"Courier New", monospace',
}

function captionStyle(settings: Settings) {
  const pixels = (value: number) =>
    settings.subtitleAutoScale ? 'calc(var(--luma-scale-unit, 1px) * ' + value + ')' : value + 'px'
  return {
    '--luma-font': fonts[settings.subtitleFont],
    '--luma-size': pixels(settings.subtitleSize),
    '--luma-translation-size': pixels(settings.translationSize),
    '--luma-weight': settings.subtitleWeight,
    '--luma-translation-weight': settings.translationWeight,
    '--luma-color': settings.subtitleColor,
    '--luma-translation-color': settings.translationColor,
    '--luma-learn': settings.learnColor,
    '--luma-known': settings.knownColor,
    '--luma-bottom': settings.subtitleBottom + '%',
    '--luma-surface': `rgb(from ${settings.subtitleBackgroundColor} r g b / ${settings.subtitleOpacity}%)`,
    '--luma-radius': pixels(settings.subtitleRadius),
    '--luma-gap': pixels(settings.subtitleLineGap),
    '--luma-pad-x': pixels(13),
    '--luma-pad-y': pixels(5),
    '--luma-translation-pad-y': pixels(4),
    '--luma-shadow': settings.subtitleShadow ? '0 1px 3px #000b, 0 0 8px #0009' : 'none',
  } as CSSProperties
}

type LayoutProps = {
  settings: Settings
  children: ReactNode
  frameRef?: Ref<HTMLDivElement>
  stackRef?: Ref<HTMLDivElement>
  onPointerLeave?: () => void
}

export function CaptionLayout({ settings, children, frameRef, stackRef, onPointerLeave }: LayoutProps) {
  return (
    <div ref={frameRef} className="luma-caption-frame" style={captionStyle(settings)}>
      <div
        ref={stackRef}
        className="luma-caption-stack"
        data-background={settings.subtitleBackground}
        onPointerLeave={onPointerLeave}
      >
        {children}
      </div>
    </div>
  )
}

export function CaptionSample({ translation }: { translation: boolean }) {
  const p = usePanelText()
  return (
    <div className="luma-lines" data-preview="">
      <div data-current="">
        <span>
          {splitWords(p.sample).map((token, index) => {
            if (token !== 'train' && token !== 'midnight') return token
            return (
              <span key={index} data-status={token === 'train' ? 'learn' : 'known'}>
                {token}
              </span>
            )
          })}
        </span>
      </div>
      {translation && (
        <div data-translation="">
          <span>{p.sampleTranslation}</span>
        </div>
      )}
    </div>
  )
}
