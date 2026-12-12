import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import type { EngineClient } from '@ll/engine-client';
import type { PlatformAdapter } from '@ll/platform';
import { ChromaView, Viewport } from '@ll/viewport';
import { CalibrationPanel } from './calibrationPanel';
import { ChromaPanel, ModePanel } from './chromaPanel';
import { ChromaExportPanel, ExportPanel, LightPanel, ViewModePanel } from './exportPanel';
import { ImagePanel } from './imagePanel';
import { DiagnosticsPanel, SpikePanel } from './panels';
import { BuildPipeline } from './pipeline';
import { ServicesContext } from './services';
import { OutlinePanel } from './outlinePanel';
import { ProfilePanel, ProjectPanel } from './profilePanel';
import { ShapePanel } from './shapePanel';
import { currentChromaFinal, useAppStore } from './store';

export interface AppProps {
  platform: PlatformAdapter;
  engine: EngineClient;
  headerAction?: ReactNode;
}

export function App({ platform, engine, headerAction }: AppProps) {
  const pipeline = useMemo(() => new BuildPipeline(engine), [engine]);

  useEffect(() => {
    const startup = new AbortController();
    let stopListening: (() => void) | undefined;
    const showError = (error: unknown) =>
      useAppStore.getState().set({ error: error instanceof Error ? error.message : String(error) });
    pipeline.start();
    void pipeline
      .loadDemo(startup.signal)
      .catch((error: unknown) => {
        if (!startup.signal.aborted) showError(error);
      })
      .then(() => {
        if (startup.signal.aborted) return;
        stopListening = platform.listenForProjectLaunch?.(
          (file) => pipeline.openProjectBytes(file.name, file.bytes),
          showError,
        );
      });
    return () => {
      startup.abort();
      stopListening?.();
      pipeline.dispose();
    };
  }, [pipeline, platform]);

  useEffect(() => {
    engine.diagnostics().then(
      (d) => useAppStore.getState().set({ diagnostics: d }),
      () => {},
    );
  }, [engine]);

  const services = useMemo(() => ({ platform, engine, pipeline }), [platform, engine, pipeline]);

  return (
    <ServicesContext.Provider value={services}>
      <div className="flex h-full flex-col bg-surface-0 text-ink-1">
        <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-4">
          <span className="min-w-0 grow truncate text-sm font-semibold tracking-tight">
            LayerLuminificator
          </span>
          {headerAction}
          <div className="w-72 max-w-[55vw] shrink-0">
            <ViewModePanel />
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <aside className="order-2 w-full shrink-0 overflow-y-auto border-line md:order-1 md:w-80 md:border-r">
            <ImagePanel />
            <ModeSwitch />
          </aside>
          <main className="order-1 min-h-[50vh] flex-1 md:order-2">
            <ViewportArea />
          </main>
          <aside className="order-3 w-full shrink-0 overflow-y-auto border-line md:w-80 md:border-l">
            <ProjectPanel />
            <ProfilePanel />
            <LightPanel />
            <ExportSwitch />
            <DiagnosticsPanel />
            <SpikePanel />
          </aside>
        </div>
      </div>
    </ServicesContext.Provider>
  );
}

function ModeSwitch() {
  const mode = useAppStore((s) => s.mode);
  return (
    <>
      <ModePanel />
      {mode === 'mono' ? (
        <>
          <ShapePanel />
          <OutlinePanel />
        </>
      ) : (
        <>
          <ChromaPanel />
          <CalibrationPanel />
        </>
      )}
    </>
  );
}

function ExportSwitch() {
  const mode = useAppStore((s) => s.mode);
  return mode === 'mono' ? <ExportPanel /> : <ChromaExportPanel />;
}

function ViewportArea() {
  const preview = useAppStore((s) => s.preview);
  const final = useAppStore((s) => s.final);
  const mode = useAppStore((s) => s.renderMode);
  const light = useAppStore((s) => s.light);
  const previewBusy = useAppStore((s) => s.previewBusy);
  const finalBusy = useAppStore((s) => s.finalBusy);
  const params = useAppStore((s) => s.params);
  const set = useAppStore((s) => s.set);

  const studio = useAppStore((s) => s.mode);
  const chromaTier = useAppStore((s) => currentChromaFinal(s) ?? s.chromaPreview);
  const chroma = useAppStore((s) => s.chroma);
  const tier = final ?? preview;
  const parts = useMemo(() => tier?.result.parts.map((p) => p.mesh), [tier]);
  const onStats = useCallback(
    (viewportStats: Parameters<typeof set>[0]['viewportStats']) => set({ viewportStats }),
    [set],
  );

  if (studio === 'chroma') {
    return (
      <div className="relative h-full w-full">
        <ChromaView
          bodies={chromaTier?.result.bodies ?? null}
          layers={chromaTier?.result.layers ?? null}
          grid={chromaTier?.result.grid ?? null}
          whiteLayers={chromaTier?.result.whiteLayers}
          alphas={chromaTier?.alphas ?? null}
          params={chromaTier?.params ?? chroma}
          mode={mode === 'heatmap' ? 'shaded' : mode}
          light={light}
          onStats={onStats}
          className="absolute inset-0"
        />
        <div className="pointer-events-none absolute left-3 top-3 space-y-1 text-xs">
          {finalBusy && (
            <div className="rounded bg-surface-2/90 px-2 py-1 text-ink-2">Building full mesh…</div>
          )}
          {!finalBusy && previewBusy && (
            <div className="rounded bg-surface-2/90 px-2 py-1 text-ink-3">Preview…</div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative h-full w-full">
      <Viewport
        mesh={tier?.result.mesh ?? null}
        parts={parts}
        mode={mode}
        backlight={{
          alpha: Math.log(100) / params.mapping.tdMm,
          cct: light.cct,
          intensity: light.intensity,
          referenceThickness: params.mapping.tMin,
        }}
        heatmapRange={[params.mapping.tMin, params.mapping.tMax + params.base.frontMm]}
        onStats={onStats}
        className="absolute inset-0"
      />
      <div className="pointer-events-none absolute left-3 top-3 space-y-1 text-xs">
        {finalBusy && (
          <div className="rounded bg-surface-2/90 px-2 py-1 text-ink-2">Building full mesh…</div>
        )}
        {!finalBusy && previewBusy && (
          <div className="rounded bg-surface-2/90 px-2 py-1 text-ink-3">Preview…</div>
        )}
        {!final && !finalBusy && preview && (
          <div className="rounded bg-surface-2/90 px-2 py-1 text-ink-3">
            Coarse preview ({preview.result.triangleCount.toLocaleString()} tris)
          </div>
        )}
      </div>
    </div>
  );
}
