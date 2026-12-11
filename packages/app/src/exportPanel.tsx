import { useAppStore } from './store';
import { useServices } from './services';
import { slicerHints } from './hints';
import { Button, Notice, Section, Segmented, Slider, Toggle } from './controls';

const ms = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)} ms`;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 text-xs">
      <dt className="text-ink-2">{label}</dt>
      <dd className="text-right tabular-nums text-ink-1">{value}</dd>
    </div>
  );
}

export function LightPanel() {
  const light = useAppStore((s) => s.light);
  const renderMode = useAppStore((s) => s.renderMode);
  const set = useAppStore((s) => s.set);
  return (
    <Section title="Backlight preview">
      <Slider
        label="Light temperature"
        value={light.cct}
        min={2200}
        max={6500}
        step={100}
        unit="K"
        disabled={renderMode !== 'backlight'}
        onChange={(cct) => set({ light: { ...light, cct } })}
      />
      <Slider
        label="Brightness"
        value={light.intensity}
        min={0.5}
        max={3}
        step={0.1}
        disabled={renderMode !== 'backlight'}
        format={(v) => `${v.toFixed(1)}×`}
        onChange={(intensity) => set({ light: { ...light, intensity } })}
      />
      <p className="text-xs leading-relaxed text-ink-3">
        Simulates a {light.cct}K LED behind the print using the filament's transmission distance.
      </p>
    </Section>
  );
}

export function ExportPanel() {
  const { platform, pipeline } = useServices();
  const preview = useAppStore((s) => s.preview);
  const final = useAppStore((s) => s.final);
  const previewBusy = useAppStore((s) => s.previewBusy);
  const finalBusy = useAppStore((s) => s.finalBusy);
  const exporting = useAppStore((s) => s.exporting);
  const autoRefine = useAppStore((s) => s.autoRefine);
  const error = useAppStore((s) => s.error);
  const notice = useAppStore((s) => s.notice);
  const exportFormat = useAppStore((s) => s.exportFormat);
  const set = useAppStore((s) => s.set);
  const printer = useAppStore((s) => s.printer);

  const tier = final ?? preview;
  const v = final?.result.validation;
  const hints = tier ? slicerHints(tier.params, v?.signedVolume ?? null, printer) : [];
  const parts = tier?.result.parts ?? [];
  const exportLabel =
    parts.length > 0 && exportFormat === 'stl'
      ? 'Export STL ZIP'
      : `Export ${exportFormat.toUpperCase()}`;

  return (
    <Section title="Export">
      <dl className="space-y-1.5">
        <Row
          label="Preview mesh"
          value={
            preview
              ? `${preview.result.triangleCount.toLocaleString()} tris · ${ms(preview.roundTripMs)}`
              : previewBusy
                ? 'building…'
                : '–'
          }
        />
        <Row
          label="Full mesh"
          value={
            final
              ? `${final.result.triangleCount.toLocaleString()} tris · ${ms(final.roundTripMs)}`
              : finalBusy
                ? 'building…'
                : autoRefine
                  ? 'waiting for edits'
                  : 'off'
          }
        />
        {final && (
          <>
            <Row
              label="Build (image · mesh)"
              value={`${ms(final.result.timings.imageMs)} · ${ms(final.result.timings.meshMs)}`}
            />
            <Row
              label="Validation"
              value={v ? (v.isWatertight ? `watertight · genus ${v.genus ?? '–'}` : 'FAILED') : '–'}
            />
            {v && <Row label="Volume" value={`${(v.signedVolume / 1000).toFixed(1)} cm³`} />}
            {parts.map((part) => (
              <Row
                key={part.name}
                label={part.name[0]?.toUpperCase() + part.name.slice(1)}
                value={`${(part.mesh.indices.length / 3).toLocaleString()} tris · ${
                  part.validation ? (part.validation.isWatertight ? 'watertight' : 'FAILED') : '–'
                }`}
              />
            ))}
            <Row
              label="Size"
              value={(() => {
                const { min, max } = final.bounds;
                const d = (a: 0 | 1 | 2) => (max[a] - min[a]).toFixed(1);
                return `${d(0)} × ${d(1)} × ${d(2)} mm`;
              })()}
            />
          </>
        )}
      </dl>
      <Toggle
        label="Refine automatically when edits settle"
        checked={autoRefine}
        onChange={(on) => set({ autoRefine: on })}
      />
      <Segmented
        label="File format"
        options={[
          { value: '3mf', label: '3MF', title: 'Compact, millimetre units; all current slicers' },
          { value: 'stl', label: 'STL', title: 'Binary STL; works everywhere' },
        ]}
        value={exportFormat}
        onChange={(f) => set({ exportFormat: f })}
      />
      <div className="flex gap-2">
        <Button onClick={() => void pipeline.refine()} disabled={finalBusy} className="flex-1">
          {finalBusy ? 'Refining…' : 'Refine now'}
        </Button>
        <Button
          primary
          onClick={() => void pipeline.exportMesh(platform, exportFormat)}
          disabled={exporting || finalBusy}
          className="flex-1"
        >
          {exporting ? 'Exporting…' : exportLabel}
        </Button>
      </div>
      <Notice error={error} notice={notice} />
      {hints.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-ink-2 hover:text-ink-1">Slicer settings</summary>
          <dl className="mt-2 space-y-1.5">
            {hints.map((h) => (
              <div key={h.label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-ink-3">{h.label}</dt>
                <dd className="text-right text-ink-2">{h.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </Section>
  );
}

export function ViewModePanel() {
  const mode = useAppStore((s) => s.renderMode);
  const set = useAppStore((s) => s.set);
  return (
    <Segmented
      options={[
        { value: 'backlight', label: 'Backlit', title: 'Simulated LED behind the print' },
        { value: 'shaded', label: 'Shaded' },
        { value: 'heatmap', label: 'Thickness' },
        { value: 'wireframe', label: 'Wire' },
      ]}
      value={mode}
      onChange={(renderMode) => set({ renderMode })}
    />
  );
}
