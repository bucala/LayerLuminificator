import { useTranslate } from './language';
import { currentChromaFinal, useAppStore } from './store';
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
  const translate = useTranslate();
  const light = useAppStore((s) => s.light);
  const renderMode = useAppStore((s) => s.renderMode);
  const set = useAppStore((s) => s.set);
  return (
    <Section title={translate('Náhľad podsvietenia', 'Backlight preview')}>
      <Slider
        label="Teplota svetla"
        value={light.cct}
        min={2200}
        max={6500}
        step={100}
        unit="K"
        disabled={renderMode !== 'backlight'}
        onChange={(cct) => set({ light: { ...light, cct } })}
      />
      <Slider
        label="Jas"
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
  const translate = useTranslate();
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
          label={translate('Sieť náhľadu', 'Preview mesh')}
          value={
            preview
              ? `${preview.result.triangleCount.toLocaleString()} tris · ${ms(preview.roundTripMs)}`
              : previewBusy
                ? 'building…'
                : '–'
          }
        />
        <Row
          label={translate('Plná sieť', 'Full mesh')}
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
              label={translate('Výpočet (obrázok · sieť)', 'Build (image · mesh)')}
              value={`${ms(final.result.timings.imageMs)} · ${ms(final.result.timings.meshMs)}`}
            />
            <Row
              label="Kontrola siete"
              value={v ? (v.isWatertight ? `watertight · genus ${v.genus ?? '–'}` : 'FAILED') : '–'}
            />
            {v && <Row label="Objem" value={`${(v.signedVolume / 1000).toFixed(1)} cm³`} />}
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
              label="Rozmery"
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
        label={translate(
          'Automaticky spresniť po úpravách',
          'Refine automatically when edits settle',
        )}
        checked={autoRefine}
        onChange={(on) => set({ autoRefine: on })}
      />
      <Segmented
        label={translate('Formát súboru', 'File format')}
        options={[
          { value: '3mf', label: '3MF', title: 'Compact, millimetre units; all current slicers' },
          { value: 'stl', label: 'STL', title: 'Binary STL; works everywhere' },
        ]}
        value={exportFormat}
        onChange={(f) => set({ exportFormat: f })}
      />
      <div className="flex gap-2">
        <Button onClick={() => void pipeline.refine()} disabled={finalBusy} className="flex-1">
          {finalBusy ? 'Refining…' : translate('Spresniť teraz', 'Refine now')}
        </Button>
        <Button
          primary
          onClick={() => void pipeline.exportMesh(platform, exportFormat)}
          disabled={exporting || finalBusy}
          className="flex-1"
        >
          {exporting ? translate('Exportuje sa…', 'Exporting…') : exportLabel}
        </Button>
      </div>
      {platform.shareFile && (
        <Button
          onClick={() => void pipeline.exportMesh(platform, exportFormat, true)}
          disabled={exporting || finalBusy}
        >
          {exportLabel.replace('Export', 'Share')}
        </Button>
      )}
      <Notice error={error} notice={notice} />
      {hints.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer text-ink-2 hover:text-ink-1">
            Nastavenia slicera
          </summary>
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
  const translate = useTranslate();
  const mode = useAppStore((s) => s.renderMode);
  const studio = useAppStore((s) => s.mode);
  const set = useAppStore((s) => s.set);
  return (
    <Segmented
      label={translate('Zobrazenie náhľadu', 'Preview display')}
      hideLabel
      options={[
        { value: 'backlight', label: 'Podsvit', title: 'Simulated LED behind the print' },
        { value: 'shaded', label: translate('Tieňovanie', 'Shaded') },
        ...(studio === 'mono'
          ? [{ value: 'heatmap' as const, label: translate('Hrúbka', 'Thickness') }]
          : []),
        { value: 'wireframe', label: translate('Drôty', 'Wire') },
      ]}
      value={studio === 'chroma' && mode === 'heatmap' ? 'shaded' : mode}
      onChange={(renderMode) => set({ renderMode })}
    />
  );
}

export function ChromaExportPanel() {
  const translate = useTranslate();
  const { platform, pipeline } = useServices();
  const preview = useAppStore((s) => s.chromaPreview);
  const final = useAppStore(currentChromaFinal);
  const previewBusy = useAppStore((s) => s.previewBusy);
  const finalBusy = useAppStore((s) => s.finalBusy);
  const exporting = useAppStore((s) => s.exporting);
  const autoRefine = useAppStore((s) => s.autoRefine);
  const error = useAppStore((s) => s.error);
  const notice = useAppStore((s) => s.notice);
  const vendor = useAppStore((s) => s.chromaVendor);
  const set = useAppStore((s) => s.set);

  const tier = final ?? preview;
  const totalTris = (t: typeof tier) =>
    t ? t.result.bodies.reduce((n, b) => n + b.indices.length / 3, 0) : 0;

  return (
    <Section title="Export">
      <dl className="space-y-1.5">
        <Row
          label={translate('Telesá náhľadu', 'Preview bodies')}
          value={
            preview
              ? `${totalTris(preview).toLocaleString()} tris · ${ms(preview.roundTripMs)}`
              : previewBusy
                ? 'building…'
                : '–'
          }
        />
        <Row
          label={translate('Plné telesá', 'Full bodies')}
          value={
            final
              ? `${totalTris(final).toLocaleString()} tris · ${ms(final.roundTripMs)}`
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
              label={translate('Výpočet (obrázok · farby · sieť)', 'Build (image · solve · mesh)')}
              value={`${ms(final.result.timings.imageMs)} · ${ms(final.result.timings.solveMs)} · ${ms(final.result.timings.meshMs)}`}
            />
            {final.result.bodies.map((b) => (
              <div key={b.name} className="flex items-center justify-between gap-3 text-xs">
                <span className="flex items-center gap-1.5 text-ink-2">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-sm border border-line"
                    style={{ backgroundColor: b.color }}
                  />
                  {b.name[0]?.toUpperCase() + b.name.slice(1)}
                </span>
                <span className="text-right tabular-nums text-ink-1">
                  {(b.indices.length / 3).toLocaleString()} tris ·{' '}
                  {b.validation ? (b.validation.isWatertight ? 'watertight' : 'FAILED') : '–'}
                </span>
              </div>
            ))}
          </>
        )}
      </dl>
      <Toggle
        label={translate(
          'Automaticky spresniť po úpravách',
          'Refine automatically when edits settle',
        )}
        checked={autoRefine}
        onChange={(on) => set({ autoRefine: on })}
      />
      <Segmented
        label="Slicer"
        options={[
          {
            value: 'bambu',
            label: 'Bambu / Orca',
            title: 'Extruder slots in model_settings.config',
          },
          { value: 'prusa', label: 'Prusa', title: 'Extruder volumes in Slic3r_PE_model.config' },
          {
            value: 'generic',
            label: 'Všeobecný',
            title: 'One object per filament, display colours',
          },
        ]}
        value={vendor}
        onChange={(chromaVendor) => set({ chromaVendor })}
      />
      <div className="flex gap-2">
        <Button
          onClick={() => void pipeline.refineChroma()}
          disabled={finalBusy}
          className="flex-1"
        >
          {finalBusy ? 'Refining…' : translate('Spresniť teraz', 'Refine now')}
        </Button>
        <Button
          primary
          onClick={() => void pipeline.exportChroma(platform, '3mf')}
          disabled={exporting || finalBusy}
          className="flex-1"
        >
          {exporting ? translate('Exportuje sa…', 'Exporting…') : 'Export 3MF'}
        </Button>
      </div>
      <Button
        onClick={() => void pipeline.exportChroma(platform, 'stl')}
        disabled={exporting || finalBusy}
        title="ZIP with one STL per filament plus print notes"
      >
        Export STL ZIP
      </Button>
      {platform.shareFile && (
        <div className="flex gap-2">
          <Button
            onClick={() => void pipeline.exportChroma(platform, '3mf', true)}
            disabled={exporting || finalBusy}
            className="flex-1"
          >
            {translate('Zdieľať 3MF', 'Share 3MF')}
          </Button>
          <Button
            onClick={() => void pipeline.exportChroma(platform, 'stl', true)}
            disabled={exporting || finalBusy}
            className="flex-1"
          >
            {translate('Zdieľať STL ZIP', 'Share STL ZIP')}
          </Button>
        </div>
      )}
      <Button
        onClick={() => void pipeline.exportSwap(platform)}
        disabled={exporting || finalBusy}
        title="One relief STL and manual filament changes"
      >
        {translate('Exportovať ZIP pre jeden extrudér', 'Export single-extruder ZIP')}
      </Button>
      <Notice error={error} notice={notice} />
      <p className="text-xs leading-relaxed text-ink-3">
        Prints face-down with the bodies stacked in one place; assign each body to its filament
        extruder. For a single extruder, the swap ZIP approximates colours with manual changes
        between layers.
      </p>
    </Section>
  );
}
