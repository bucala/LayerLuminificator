import { useTranslate } from './language';
import type { Outline, OutlineKind } from '@ll/schemas';
import { Section, Segmented, Slider, Toggle } from './controls';
import { useAppStore } from './store';

const DEFAULTS: Record<OutlineKind, Outline> = {
  rect: { kind: 'rect' },
  ellipse: { kind: 'ellipse' },
  heart: { kind: 'heart' },
  alpha: { kind: 'alpha', threshold: 0.5, smoothingMm: 0.4 },
  luminance: { kind: 'luminance', threshold: 0.5, keepDark: true, smoothingMm: 0.4 },
};

/** Outline of the part: rectangle, preset shapes or a silhouette traced from the picture. */
export function OutlinePanel() {
  const translate = useTranslate();
  const params = useAppStore((s) => s.params);
  const hasAlpha = useAppStore((s) => Boolean(s.image?.prepared.preview.alpha));
  const update = useAppStore((s) => s.update);
  if (
    params.shape.kind === 'lampshade' ||
    params.shape.kind === 'lightBox' ||
    params.shape.kind === 'sphere'
  )
    return null;

  const outline = params.outline;
  const setKind = (kind: OutlineKind) =>
    update((p) => ({
      ...p,
      outline: DEFAULTS[kind],
      // Holes and the stand base only fit the rectangular outline.
      ...(kind !== 'rect' && {
        holes: { ...p.holes, count: 0 },
        base: { ...p.base, heightMm: 0 },
      }),
    }));
  const patch = (change: Partial<Outline>) =>
    update((p) => ({ ...p, outline: { ...p.outline, ...change } as Outline }));

  const options: Array<{ value: OutlineKind; label: string; title?: string }> = [
    { value: 'rect', label: translate('Obdĺžnik', 'Rectangle') },
    { value: 'ellipse', label: translate('Ovál', 'Oval') },
    { value: 'heart', label: translate('Srdce', 'Heart') },
    {
      value: 'luminance',
      label: translate('Silueta', 'Silhouette'),
      title: translate('Vytvoriť obrys podľa jasu obrázka', 'Trace the picture by brightness'),
    },
  ];
  if (hasAlpha || outline.kind === 'alpha') {
    options.push({
      value: 'alpha',
      label: translate('Výrez', 'Cutout'),
      title: translate(
        'Vytvoriť obrys podľa priehľadnosti obrázka',
        'Follow the picture transparency',
      ),
    });
  }

  return (
    <Section title={translate('Obrys', 'Outline')}>
      <Segmented
        label={translate('Obrys', 'Outline')}
        hideLabel
        options={options}
        value={outline.kind}
        onChange={setKind}
      />
      {outline.kind === 'luminance' && (
        <>
          <Slider
            label={translate('Prah jasu', 'Brightness threshold')}
            value={outline.threshold}
            min={0.02}
            max={0.98}
            step={0.01}
            format={(v) => v.toFixed(2)}
            onChange={(threshold) => patch({ threshold })}
          />
          <Toggle
            label={translate(
              'Zachovať tmavé časti (inak svetlé)',
              'Keep the dark parts (off keeps the bright parts)',
            )}
            checked={outline.keepDark}
            onChange={(keepDark) => patch({ keepDark })}
          />
        </>
      )}
      {outline.kind === 'alpha' && (
        <Slider
          label={translate('Prah nepriehľadnosti', 'Opacity threshold')}
          value={outline.threshold}
          min={0.02}
          max={0.98}
          step={0.01}
          format={(v) => v.toFixed(2)}
          onChange={(threshold) => patch({ threshold })}
        />
      )}
      {(outline.kind === 'luminance' || outline.kind === 'alpha') && (
        <Slider
          label={translate('Vyhladenie obrysu', 'Outline smoothing')}
          value={outline.smoothingMm}
          min={0}
          max={3}
          step={0.1}
          unit="mm"
          format={(v) => v.toFixed(1)}
          onChange={(smoothingMm) => patch({ smoothingMm })}
        />
      )}
      {outline.kind !== 'rect' && (
        <p className="text-xs text-ink-3">
          The frame width sets how far the solid edge reaches beyond the picture.
        </p>
      )}
    </Section>
  );
}
