import { useCallback, useEffect, useMemo, useRef } from 'react';
import { LatestOnly, isAbortError, type EngineClient } from '@ll/engine-client';
import type { PlatformAdapter } from '@ll/platform';
import { TestSheetParamsSchema, type TestSheetParams } from '@ll/schemas';
import { Viewport, type RenderMode } from '@ll/viewport';
import { useAppStore } from './store';
import { DiagnosticsPanel, MeshPanel, SpikePanel } from './panels';
import { ServicesContext, useServices } from './services';

export interface AppProps {
  platform: PlatformAdapter;
  engine: EngineClient;
}

const PRESETS: Array<{ label: string; params: TestSheetParams }> = [
  {
    label: 'Quick 60×40 @0.2',
    params: { widthMm: 60, heightMm: 40, pitch: 0.2, tMin: 0.8, tMax: 3 },
  },
  {
    label: 'Default 100×75 @0.2',
    params: { widthMm: 100, heightMm: 75, pitch: 0.2, tMin: 0.8, tMax: 3 },
  },
  {
    label: 'Benchmark 150×100 @0.15',
    params: { widthMm: 150, heightMm: 100, pitch: 0.15, tMin: 0.8, tMax: 3 },
  },
  {
    label: 'Stress 200×150 @0.1',
    params: { widthMm: 200, heightMm: 150, pitch: 0.1, tMin: 0.8, tMax: 3 },
  },
];

export function App({ platform, engine }: AppProps) {
  const latest = useRef(new LatestOnly());
  const set = useAppStore((s) => s.set);

  const build = useCallback(() => {
    const { params, validate } = useAppStore.getState();
    const parsed = TestSheetParamsSchema.safeParse(params);
    if (!parsed.success) {
      set({ status: 'error', error: parsed.error.issues.map((i) => i.message).join('; ') });
      return;
    }
    const signal = latest.current.next();
    const started = performance.now();
    set({ status: 'building', error: null });
    engine.buildTestSheet(parsed.data, { validate, signal }).then(
      (r) => {
        if (signal.aborted) return;
        set({
          status: 'idle',
          mesh: r.mesh,
          summary: {
            triangleCount: r.triangleCount,
            vertexCount: r.mesh.positions.length / 3,
            timings: r.timings,
            roundTripMs: performance.now() - started,
            validation: r.validation,
          },
        });
      },
      (error: unknown) => {
        if (isAbortError(error)) return;
        set({ status: 'error', error: error instanceof Error ? error.message : String(error) });
      },
    );
  }, [engine, set]);

  const cancel = useCallback(() => {
    latest.current.cancel();
    set({ status: 'idle' });
  }, [set]);

  useEffect(() => {
    engine.diagnostics().then(
      (d) => set({ diagnostics: d }),
      () => {},
    );
    build();
  }, [engine, build, set]);

  const services = useMemo(
    () => ({ platform, engine, build, cancel }),
    [platform, engine, build, cancel],
  );

  return (
    <ServicesContext.Provider value={services}>
      <div className="flex h-full flex-col bg-surface-0 text-ink-1">
        <TopBar />
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside className="order-2 w-full shrink-0 overflow-y-auto border-line md:order-1 md:w-72 md:border-r">
            <ParamsPanel />
          </aside>
          <main className="order-1 min-h-[50vh] flex-1 md:order-2">
            <ViewportArea />
          </main>
          <aside className="order-3 w-full shrink-0 space-y-px overflow-y-auto border-line md:w-80 md:border-l">
            <MeshPanel />
            <DiagnosticsPanel />
            <SpikePanel />
          </aside>
        </div>
      </div>
    </ServicesContext.Provider>
  );
}

function TopBar() {
  const mode = useAppStore((s) => s.renderMode);
  const set = useAppStore((s) => s.set);
  const modes: RenderMode[] = ['shaded', 'wireframe', 'heatmap'];
  return (
    <header className="flex h-11 shrink-0 items-center justify-between border-b border-line px-4">
      <div className="flex items-baseline gap-2">
        <span className="text-sm font-semibold tracking-tight">LayerLuminificator</span>
        <span className="hidden text-xs text-ink-3 sm:inline">Phase 0 · engine spike</span>
      </div>
      <div
        className="flex rounded-md border border-line p-0.5"
        role="radiogroup"
        aria-label="Render mode"
      >
        {modes.map((m) => (
          <button
            key={m}
            role="radio"
            aria-checked={mode === m}
            onClick={() => set({ renderMode: m })}
            className={`rounded px-2.5 py-1 text-xs capitalize transition-colors ${
              mode === m ? 'bg-surface-2 text-ink-1' : 'text-ink-3 hover:text-ink-2'
            }`}
          >
            {m}
          </button>
        ))}
      </div>
    </header>
  );
}

function ViewportArea() {
  const mesh = useAppStore((s) => s.mesh);
  const mode = useAppStore((s) => s.renderMode);
  const status = useAppStore((s) => s.status);
  const set = useAppStore((s) => s.set);
  const onStats = useCallback(
    (viewportStats: Parameters<typeof set>[0]['viewportStats']) => set({ viewportStats }),
    [set],
  );
  return (
    <div className="relative h-full w-full">
      <Viewport mesh={mesh} mode={mode} onStats={onStats} className="absolute inset-0" />
      {status === 'building' && (
        <div className="pointer-events-none absolute left-3 top-3 rounded bg-surface-2/90 px-2 py-1 text-xs text-ink-2">
          Generating mesh…
        </div>
      )}
    </div>
  );
}

function NumberField({
  label,
  unit,
  k,
  step,
}: {
  label: string;
  unit: string;
  k: keyof TestSheetParams;
  step: number;
}) {
  const value = useAppStore((s) => s.params[k]);
  const setParam = useAppStore((s) => s.setParam);
  return (
    <label className="flex items-center justify-between gap-3 text-xs">
      <span className="text-ink-2">{label}</span>
      <span className="flex items-center gap-1.5">
        <input
          type="number"
          inputMode="decimal"
          step={step}
          value={value}
          onChange={(e) => setParam(k, e.target.valueAsNumber)}
          className="w-20 rounded border border-line bg-surface-1 px-2 py-1 text-right tabular-nums text-ink-1 outline-none focus:border-accent"
        />
        <span className="w-6 text-ink-3">{unit}</span>
      </span>
    </label>
  );
}

function estimateTriangles(p: TestSheetParams): number {
  const w = Math.round(p.widthMm / p.pitch) + 1;
  const h = Math.round(p.heightMm / p.pitch) + 1;
  return 4 * (w - 1) * (h - 1) + 4 * (w - 1 + h - 1);
}

function ParamsPanel() {
  const { build, cancel } = useServices();
  const params = useAppStore((s) => s.params);
  const validate = useAppStore((s) => s.validate);
  const status = useAppStore((s) => s.status);
  const error = useAppStore((s) => s.error);
  const set = useAppStore((s) => s.set);
  const estimate = Number.isFinite(params.widthMm / params.pitch) ? estimateTriangles(params) : 0;

  return (
    <section className="space-y-5 p-4">
      <div>
        <h2 className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-3">
          Test sheet
        </h2>
        <p className="text-xs leading-relaxed text-ink-3">
          Synthetic flat lithophane used to exercise the engine, worker pool and viewport.
        </p>
      </div>
      <div className="space-y-2.5">
        <NumberField label="Width" unit="mm" k="widthMm" step={5} />
        <NumberField label="Height" unit="mm" k="heightMm" step={5} />
        <NumberField label="Pitch" unit="mm" k="pitch" step={0.05} />
        <NumberField label="Min thickness" unit="mm" k="tMin" step={0.1} />
        <NumberField label="Max thickness" unit="mm" k="tMax" step={0.1} />
      </div>
      <label className="flex items-center gap-2 text-xs text-ink-2">
        <input
          type="checkbox"
          checked={validate}
          onChange={(e) => set({ validate: e.target.checked })}
          className="accent-accent"
        />
        Validate mesh in worker
      </label>
      <div className="text-xs text-ink-3">
        Estimated <span className="tabular-nums text-ink-2">{estimate.toLocaleString()}</span>{' '}
        triangles
      </div>
      <div className="flex gap-2">
        <button
          onClick={build}
          className="flex-1 rounded-md bg-accent px-3 py-2 text-xs font-medium text-surface-0 hover:bg-accent/90"
        >
          Generate
        </button>
        {status === 'building' && (
          <button
            onClick={cancel}
            className="rounded-md border border-line px-3 py-2 text-xs text-ink-2 hover:bg-surface-1"
          >
            Cancel
          </button>
        )}
      </div>
      {error && (
        <p className="rounded border border-danger/40 bg-danger/10 p-2 text-xs text-danger">
          {error}
        </p>
      )}
      <div className="space-y-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-ink-3">Presets</h3>
        {PRESETS.map((p) => (
          <button
            key={p.label}
            onClick={() => {
              set({ params: p.params });
              build();
            }}
            className="block w-full rounded border border-line px-2.5 py-1.5 text-left text-xs text-ink-2 hover:bg-surface-1"
          >
            {p.label}
            <span className="float-right tabular-nums text-ink-3">
              {(estimateTriangles(p.params) / 1e6).toFixed(2)}M
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}
