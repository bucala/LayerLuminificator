import { CHROMA_CHANNELS, type ChromaChannel, type ChromaParams, type Filament } from '@ll/schemas';
import { Button, Section, Segmented, Slider, Toggle } from './controls';
import { useAppStore } from './store';

const CHANNEL_LABEL: Record<ChromaChannel | 'white', string> = {
  c: 'Cyan',
  m: 'Magenta',
  y: 'Yellow',
  k: 'Black',
  white: 'White backing',
};

/** Lithophane / chromaphane studio switch. */
export function ModePanel() {
  const mode = useAppStore((s) => s.mode);
  const set = useAppStore((s) => s.set);
  return (
    <Section title="Studio">
      <Segmented
        label="Studio"
        hideLabel
        options={[
          { value: 'mono', label: 'Lithophane', title: 'Single-colour relief' },
          { value: 'chroma', label: 'Chromaphane', title: 'Full-colour CMYKW print' },
        ]}
        value={mode}
        onChange={(mode) => set({ mode })}
      />
    </Section>
  );
}

function FilamentEditor({
  channel,
  filament,
  onChange,
}: {
  channel: ChromaChannel | 'white';
  filament: Filament;
  onChange: (f: Filament) => void;
}) {
  return (
    <details className="rounded border border-line px-2 py-1.5">
      <summary className="flex cursor-pointer items-center gap-2 text-xs text-ink-2">
        <span
          className="inline-block h-3.5 w-3.5 shrink-0 rounded-sm border border-line"
          style={{ backgroundColor: filament.color }}
        />
        <span className="flex-1">
          {CHANNEL_LABEL[channel]} · {filament.name}
        </span>
        {filament.alphaMm && (
          <span className="rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-3">
            calibrated
          </span>
        )}
      </summary>
      <div className="mt-2 space-y-2">
        <label className="flex items-center gap-2 text-xs text-ink-2">
          Colour
          <input
            type="color"
            value={filament.color}
            onChange={(e) => onChange({ ...filament, color: e.target.value })}
            className="h-6 w-10 cursor-pointer rounded border border-line bg-surface-1"
          />
          <input
            type="text"
            value={filament.name}
            maxLength={80}
            onChange={(e) => onChange({ ...filament, name: e.target.value })}
            className="min-w-0 flex-1 rounded border border-line bg-surface-1 px-1.5 py-1 text-xs text-ink-1"
          />
        </label>
        <Slider
          label="Transmission distance"
          value={filament.tdMm}
          min={0.2}
          max={8}
          step={0.1}
          unit="mm"
          format={(v) => v.toFixed(1)}
          onChange={(tdMm) => onChange({ ...filament, tdMm })}
        />
        {filament.alphaMm && (
          <Button
            onClick={() => onChange({ ...filament, alphaMm: null })}
            title="Forget the step-wedge calibration and derive absorption from the TD"
          >
            Reset calibration
          </Button>
        )}
      </div>
    </details>
  );
}

const ORDER_OPTIONS: Array<{ value: string; label: string; order: ChromaChannel[] }> = [
  { value: 'ymck', label: 'Y M C K', order: ['y', 'm', 'c', 'k'] },
  { value: 'ycmk', label: 'Y C M K', order: ['y', 'c', 'm', 'k'] },
  { value: 'mcyk', label: 'M C Y K', order: ['m', 'c', 'y', 'k'] },
  { value: 'kcmy', label: 'K C M Y', order: ['k', 'c', 'm', 'y'] },
];

export function ChromaPanel() {
  const chroma = useAppStore((s) => s.chroma);
  const autoHeight = useAppStore((s) => s.autoHeight);
  const setAutoHeight = useAppStore((s) => s.setAutoHeight);
  const update = useAppStore((s) => s.updateChroma);

  const setFilament = (channel: ChromaChannel | 'white') => (f: Filament) =>
    update((p) =>
      channel === 'white'
        ? { ...p, white: f }
        : { ...p, filaments: { ...p.filaments, [channel]: f } },
    );

  const orderValue =
    ORDER_OPTIONS.find((o) => o.order.every((c, i) => chroma.order[i] === c))?.value ?? 'custom';

  return (
    <>
      <Section title="Chromaphane">
        <Slider
          label="Width"
          value={chroma.widthMm}
          min={30}
          max={250}
          step={1}
          unit="mm"
          onChange={(widthMm) => update((p) => ({ ...p, widthMm }))}
        />
        <Slider
          label={autoHeight ? 'Height (from crop)' : 'Height'}
          value={chroma.heightMm}
          min={20}
          max={250}
          step={1}
          unit="mm"
          disabled={autoHeight}
          onChange={(heightMm) => update((p) => ({ ...p, heightMm }))}
        />
        <Toggle label="Fit height to picture" checked={autoHeight} onChange={setAutoHeight} />
        <Slider
          label="Pixel size"
          value={chroma.pixelMm}
          min={0.3}
          max={1.2}
          step={0.05}
          unit="mm"
          format={(v) => v.toFixed(2)}
          onChange={(pixelMm) => update((p) => ({ ...p, pixelMm }))}
        />
        <Slider
          label="Layer height"
          value={chroma.layerHeightMm}
          min={0.04}
          max={0.28}
          step={0.02}
          unit="mm"
          format={(v) => v.toFixed(2)}
          onChange={(layerHeightMm) => update((p) => ({ ...p, layerHeightMm }))}
        />
        <Slider
          label="Frame width"
          value={chroma.borderMm}
          min={0}
          max={10}
          step={0.5}
          unit="mm"
          onChange={(borderMm) => update((p) => ({ ...p, borderMm }))}
        />
      </Section>
      <Section title="Colour">
        <Slider
          label="Exposure"
          value={chroma.exposure}
          min={0.3}
          max={1}
          step={0.05}
          format={(v) => v.toFixed(2)}
          onChange={(exposure) => update((p) => ({ ...p, exposure }))}
        />
        <Slider
          label="Grey component replacement"
          value={chroma.gcr}
          min={0}
          max={1}
          step={0.05}
          format={(v) => v.toFixed(2)}
          onChange={(gcr) => update((p) => ({ ...p, gcr }))}
        />
        <Toggle
          label="Dither the layer counts"
          checked={chroma.dither}
          onChange={(dither) => update((p) => ({ ...p, dither }))}
        />
        <Segmented
          label="Stacking order (from the bed)"
          options={ORDER_OPTIONS.map((o) => ({ value: o.value, label: o.label }))}
          value={orderValue}
          onChange={(v) => {
            const o = ORDER_OPTIONS.find((x) => x.value === v);
            if (o) update((p) => ({ ...p, order: o.order as ChromaParams['order'] }));
          }}
        />
        <Slider
          label="White backing"
          value={chroma.whiteMm}
          min={0.2}
          max={2}
          step={0.1}
          unit="mm"
          format={(v) => v.toFixed(1)}
          onChange={(whiteMm) => update((p) => ({ ...p, whiteMm }))}
        />
        <Slider
          label="Smallest feature"
          value={chroma.minFeatureMm}
          min={0}
          max={1.2}
          step={0.1}
          unit="mm"
          format={(v) => v.toFixed(1)}
          onChange={(minFeatureMm) => update((p) => ({ ...p, minFeatureMm }))}
        />
        <details className="text-xs">
          <summary className="cursor-pointer text-ink-2 hover:text-ink-1">
            Maximum thickness per colour
          </summary>
          <div className="mt-2 space-y-3">
            {CHROMA_CHANNELS.map((c) => (
              <Slider
                key={c}
                label={CHANNEL_LABEL[c]}
                value={chroma.maxMm[c]}
                min={0.2}
                max={1.6}
                step={0.1}
                unit="mm"
                format={(v) => v.toFixed(1)}
                onChange={(v) => update((p) => ({ ...p, maxMm: { ...p.maxMm, [c]: v } }))}
              />
            ))}
          </div>
        </details>
      </Section>
      <Section title="Filaments">
        {CHROMA_CHANNELS.map((c) => (
          <FilamentEditor
            key={c}
            channel={c}
            filament={chroma.filaments[c]}
            onChange={setFilament(c)}
          />
        ))}
        <FilamentEditor channel="white" filament={chroma.white} onChange={setFilament('white')} />
        <p className="text-xs leading-relaxed text-ink-3">
          Absorption is derived from the transmission distance and colour, or fitted with the
          calibration wizard below.
        </p>
      </Section>
    </>
  );
}
