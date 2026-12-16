import { useTranslate } from './language';
import { DEFAULT_IMAGE_ADJUST } from '@ll/schemas';
import { Button, Section, Segmented, Slider, Toggle } from './controls';
import { CropEditor } from './imageEditor';
import { ToneCurveEditor } from './toneCurveEditor';
import { useServices } from './services';
import { useAppStore } from './store';

export function ImagePanel() {
  const translate = useTranslate();
  const { platform, pipeline } = useServices();
  const image = useAppStore((s) => s.image);
  const studio = useAppStore((s) => s.mode);
  const adj = useAppStore((s) => (s.mode === 'chroma' ? s.chroma.image : s.params.image));
  const importing = useAppStore((s) => s.importing);
  const update = useAppStore((s) => s.update);
  const updateChroma = useAppStore((s) => s.updateChroma);

  const openImage = async () => {
    const file = await platform.openFile([
      { description: 'Images', mime: 'image/*', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
    ]);
    if (file) await pipeline.importBytes(file.name, file.bytes);
  };

  const setImage = (patch: Partial<typeof adj>) => {
    if (studio === 'chroma') updateChroma((p) => ({ ...p, image: { ...p.image, ...patch } }));
    else update((p) => ({ ...p, image: { ...p.image, ...patch } }));
  };

  return (
    <Section title={translate('Obrázok', 'Picture')}>
      <div className="flex items-center gap-2">
        <Button primary onClick={() => void openImage()} disabled={importing} className="flex-1">
          {importing ? 'Opening…' : translate('Otvoriť obrázok', 'Open image')}
        </Button>
        <Button
          onClick={() => void pipeline.loadDemo()}
          title={translate('Načítať vstavanú ukážku', 'Load the built-in sample')}
        >
          {translate('Ukážka', 'Sample')}
        </Button>
      </div>
      {image && (
        <p className="truncate text-xs text-ink-3" title={image.name}>
          {image.name} · {image.prepared.sourceWidth}×{image.prepared.sourceHeight}px
          {image.isDemo ? ' · built-in' : ''}
        </p>
      )}
      {image && (
        <CropEditor
          image={image.prepared}
          color={studio === 'chroma'}
          rotateQuarter={adj.rotateQuarter}
          crop={adj.crop}
          onChange={(crop) => setImage({ crop })}
        />
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button
          onClick={() => setImage({ rotateQuarter: (adj.rotateQuarter + 3) % 4 })}
          title={translate('Otočiť o 90° doľava', 'Rotate 90° counter-clockwise')}
        >
          ⟲ 90°
        </Button>
        <Button
          onClick={() => setImage({ rotateQuarter: (adj.rotateQuarter + 1) % 4 })}
          title={translate('Otočiť o 90° doprava', 'Rotate 90° clockwise')}
        >
          ⟳ 90°
        </Button>
      </div>
      <Slider
        label={translate('Jemné otočenie', 'Fine rotation')}
        value={adj.rotateDeg}
        min={-45}
        max={45}
        step={0.5}
        unit="°"
        onChange={(rotateDeg) => setImage({ rotateDeg })}
      />
      <div className="flex gap-4">
        <Toggle
          label={translate('Zrkadliť', 'Mirror')}
          checked={adj.mirror}
          onChange={(mirror) => setImage({ mirror })}
        />
        <Toggle
          label={translate('Invertovať', 'Invert')}
          checked={adj.invert}
          onChange={(invert) => setImage({ invert })}
        />
      </div>
      <Slider
        label="Jas"
        value={adj.brightness}
        min={-1}
        max={1}
        step={0.01}
        format={(v) => v.toFixed(2)}
        onChange={(brightness) => setImage({ brightness })}
      />
      <Slider
        label="Kontrast"
        value={adj.contrast}
        min={0.2}
        max={2.5}
        step={0.01}
        format={(v) => v.toFixed(2)}
        onChange={(contrast) => setImage({ contrast })}
      />
      <Slider
        label="Gama"
        value={adj.gamma}
        min={0.3}
        max={3}
        step={0.01}
        format={(v) => v.toFixed(2)}
        onChange={(gamma) => setImage({ gamma })}
      />
      <ToneCurveEditor curve={adj.curve} onChange={(curve) => setImage({ curve })} />
      <Slider
        label="Doostrenie"
        value={adj.sharpenAmount}
        min={0}
        max={3}
        step={0.05}
        format={(v) => (v === 0 ? 'off' : v.toFixed(2))}
        onChange={(sharpenAmount) => setImage({ sharpenAmount })}
      />
      <Slider
        label="Polomer doostrenia"
        value={adj.sharpenRadiusMm}
        min={0.1}
        max={3}
        step={0.05}
        unit="mm"
        disabled={adj.sharpenAmount === 0}
        onChange={(sharpenRadiusMm) => setImage({ sharpenRadiusMm })}
      />
      <Slider
        label="Vyhladenie"
        value={adj.smoothingMm}
        min={0}
        max={2}
        step={0.05}
        unit="mm"
        onChange={(smoothingMm) => setImage({ smoothingMm })}
      />
      <Button onClick={() => setImage({ ...DEFAULT_IMAGE_ADJUST, crop: adj.crop })}>
        {translate('Obnoviť tónové úpravy', 'Reset tone edits')}
      </Button>
    </Section>
  );
}
