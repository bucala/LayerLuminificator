import type { ReactNode } from 'react';
import { useAppStore } from './store';
import { useServices } from './services';

function Panel({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="border-b border-line p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-ink-3">{title}</h2>
        {action}
      </div>
      <dl className="space-y-1.5 text-xs">{children}</dl>
    </section>
  );
}

function Row({
  label,
  value,
  tone,
}: {
  label: string;
  value: ReactNode;
  tone?: 'ok' | 'bad' | 'muted';
}) {
  const color =
    tone === 'ok'
      ? 'text-ok'
      : tone === 'bad'
        ? 'text-danger'
        : tone === 'muted'
          ? 'text-ink-3'
          : 'text-ink-1';
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-ink-2">{label}</dt>
      <dd className={`text-right tabular-nums ${color}`}>{value}</dd>
    </div>
  );
}

const ms = (v: number) => `${v.toFixed(v < 10 ? 1 : 0)} ms`;
const yesNo = (v: boolean) => (v ? 'yes' : 'no');

export function MeshPanel() {
  const summary = useAppStore((s) => s.summary);
  const { platform } = useServices();
  if (!summary) {
    return (
      <Panel title="Mesh">
        <Row label="Status" value="no mesh yet" tone="muted" />
      </Panel>
    );
  }
  const v = summary.validation;
  const exportReport = async () => {
    const json = JSON.stringify({ ...summary, exportedAt: new Date().toISOString() }, null, 2);
    await platform.saveFile(new TextEncoder().encode(json), 'mesh-report.json', {
      description: 'JSON report',
      mime: 'application/json',
      extensions: ['json'],
    });
  };
  return (
    <Panel
      title="Mesh"
      action={
        <button onClick={exportReport} className="text-xs text-accent hover:underline">
          Save report
        </button>
      }
    >
      <Row label="Triangles" value={summary.triangleCount.toLocaleString()} />
      <Row label="Vertices" value={summary.vertexCount.toLocaleString()} />
      <Row label="Mesh build (worker)" value={ms(summary.timings.meshMs)} />
      <Row label="Copy out of WASM" value={ms(summary.timings.copyMs)} />
      <Row
        label="Validation"
        value={v ? ms(summary.timings.validateMs) : 'skipped'}
        tone={v ? undefined : 'muted'}
      />
      <Row label="Round trip to UI" value={ms(summary.roundTripMs)} />
      {v && (
        <>
          <Row
            label="Watertight"
            value={yesNo(v.isWatertight)}
            tone={v.isWatertight ? 'ok' : 'bad'}
          />
          <Row
            label="Boundary / non-manifold"
            value={`${v.boundaryEdges} / ${v.nonManifoldEdges}`}
            tone={v.boundaryEdges + v.nonManifoldEdges ? 'bad' : undefined}
          />
          <Row label="Shells · genus" value={`${v.shells} · ${v.genus ?? '–'}`} />
          <Row label="Volume" value={`${(v.signedVolume / 1000).toFixed(2)} cm³`} />
        </>
      )}
    </Panel>
  );
}

export function DiagnosticsPanel() {
  const d = useAppStore((s) => s.diagnostics);
  const stats = useAppStore((s) => s.viewportStats);
  const { platform, engine } = useServices();
  return (
    <Panel title="Environment">
      <Row label="Host" value={platform.kind} />
      <Row label="Engine" value={d ? `v${d.engineVersion}` : '…'} />
      <Row label="Workers" value={engine.poolSize} />
      <Row label="CPU threads" value={d?.hardwareConcurrency ?? '…'} />
      <Row
        label="Cross-origin isolated"
        value={d ? yesNo(d.crossOriginIsolated) : '…'}
        tone={d?.crossOriginIsolated ? 'ok' : 'muted'}
      />
      <Row
        label="SharedArrayBuffer"
        value={d ? yesNo(d.sharedArrayBuffer) : '…'}
        tone={d?.sharedArrayBuffer ? 'ok' : 'muted'}
      />
      <Row label="WASM SIMD" value={d ? yesNo(d.wasmSimd) : '…'} />
      <Row
        label="GPU"
        value={
          <span className="block max-w-44 truncate" title={stats?.renderer}>
            {stats?.renderer ?? '…'}
          </span>
        }
      />
      <Row
        label="Frame rate"
        value={stats ? `${stats.fps.toFixed(0)} fps (${stats.frameMs.toFixed(1)} ms)` : '…'}
      />
      <Row label="Drawn triangles" value={stats ? stats.triangles.toLocaleString() : '…'} />
    </Panel>
  );
}

export function SpikePanel() {
  const spike = useAppStore((s) => s.spike);
  const running = useAppStore((s) => s.spikeRunning);
  const set = useAppStore((s) => s.set);
  const { engine } = useServices();
  const run = () => {
    set({ spikeRunning: true });
    engine.manifoldSpike().then(
      (r) => set({ spike: r, spikeRunning: false }),
      (e: unknown) =>
        set({ spike: { loadMs: 0, cases: [], error: String(e) }, spikeRunning: false }),
    );
  };
  return (
    <Panel
      title="Manifold spike"
      action={
        <button
          onClick={run}
          disabled={running}
          className="text-xs text-accent hover:underline disabled:opacity-50"
        >
          {running ? 'Running…' : 'Run'}
        </button>
      }
    >
      {!spike && <Row label="Booleans in worker" value="not run" tone="muted" />}
      {spike && (
        <>
          <Row label="Load" value={ms(spike.loadMs)} />
          {spike.cases.map((c) => (
            <Row
              key={c.name}
              label={c.name}
              value={`${c.ok ? 'ok' : c.status} · ${ms(c.elapsedMs)} · ${c.outputTriangles.toLocaleString()} tris`}
              tone={c.ok ? 'ok' : 'bad'}
            />
          ))}
          {spike.error && <Row label="Error" value={spike.error} tone="bad" />}
        </>
      )}
    </Panel>
  );
}
