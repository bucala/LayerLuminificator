import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ManifoldSpikeResult } from '@ll/schemas';
import { useServices } from './services';
import { useAppStore } from './store';
import { Section } from './controls';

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

const yesNo = (v: boolean) => (v ? 'yes' : 'no');

export function DiagnosticsPanel() {
  const d = useAppStore((s) => s.diagnostics);
  const stats = useAppStore((s) => s.viewportStats);
  const { engine } = useServices();
  return (
    <Section title="Prostredie">
      <dl className="space-y-1.5 text-xs">
        <Row label="Výpočtové jadro" value={d ? `v${d.engineVersion}` : '…'} />
        <Row label="Pracovníci" value={engine.poolSize} />
        <Row label="Vlákna procesora" value={d?.hardwareConcurrency ?? '…'} />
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
          label="Snímková frekvencia"
          value={stats ? `${stats.fps.toFixed(0)} fps (${stats.frameMs.toFixed(1)} ms)` : '…'}
        />
      </dl>
    </Section>
  );
}

export function SpikePanel() {
  const { engine } = useServices();
  const [spike, setSpike] = useState<ManifoldSpikeResult | null>(null);
  const [running, setRunning] = useState(false);
  const run = () => {
    setRunning(true);
    engine.manifoldSpike().then(
      (r) => {
        setSpike(r);
        setRunning(false);
      },
      (e: unknown) => {
        setSpike({ loadMs: 0, cases: [], error: String(e) });
        setRunning(false);
      },
    );
  };
  return (
    <Section title="Test Manifold">
      <button onClick={run} disabled={running} className="text-xs text-accent hover:underline">
        {running ? 'Prebieha…' : 'Spustiť test operácií'}
      </button>
      <dl className="space-y-1.5 text-xs">
        {spike &&
          spike.cases.map((c) => (
            <Row
              key={c.name}
              label={c.name}
              value={`${c.ok ? 'ok' : c.status} · ${c.elapsedMs.toFixed(0)} ms · ${c.outputTriangles.toLocaleString()} tris`}
              tone={c.ok ? 'ok' : 'bad'}
            />
          ))}
        {spike?.error && <Row label="Chyba" value={spike.error} tone="bad" />}
      </dl>
    </Section>
  );
}
