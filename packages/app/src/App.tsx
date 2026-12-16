import { setLanguage, useLanguage, useTranslate } from './language';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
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
import { viewportTier } from './viewportTier';

export interface AppProps {
  platform: PlatformAdapter;
  engine: EngineClient;
  headerAction?: ReactNode;
}

export function App({ platform, engine, headerAction }: AppProps) {
  const translate = useTranslate();
  const pipeline = useMemo(() => new BuildPipeline(engine), [engine]);
  const language = useLanguage((state) => state.language);
  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);
  const [sheet, setSheet] = useState<'edit' | 'output' | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem('ll-appearance') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('ll-appearance', theme);
    } catch {
      // The appearance still applies if storage is unavailable.
    }
  }, [theme]);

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
          <h1 className="min-w-0 grow truncate text-sm font-semibold tracking-tight">
            LayerLuminificator
          </h1>
          {headerAction}
          <details className="relative z-20 shrink-0">
            <summary
              className="cursor-pointer rounded px-1 text-sm"
              title={translate('Nastavenia aplikácie', 'Application settings')}
              aria-label={translate('Nastavenia aplikácie', 'Application settings')}
            >
              ⚙
            </summary>
            <div className="absolute right-0 mt-2 w-48 rounded border border-line bg-surface-1 p-3 shadow-lg">
              <label className="mb-3 block text-sm">
                {translate('Jazyk', 'Language')}
                <select
                  className="mt-1 block w-full rounded border border-line bg-surface-2 p-1"
                  value={language}
                  onChange={(event) =>
                    setLanguage(event.currentTarget.value === 'en' ? 'en' : 'sk')
                  }
                >
                  <option value="sk" lang="sk">
                    Slovenský
                  </option>
                  <option value="en" lang="en">
                    English
                  </option>
                </select>
              </label>
              <label className="block text-sm">
                {translate('Vzhľad aplikácie', 'Application appearance')}
                <select
                  className="mt-1 block w-full rounded border border-line bg-surface-2 p-1"
                  value={theme}
                  onChange={(event) =>
                    setTheme(event.currentTarget.value === 'light' ? 'light' : 'dark')
                  }
                >
                  <option value="dark">{translate('Tmavý', 'Dark')}</option>
                  <option value="light">{translate('Svetlý', 'Light')}</option>
                </select>
              </label>
            </div>
          </details>
          <div className="w-72 max-w-[55vw] shrink-0">
            <ViewModePanel />
          </div>
        </header>
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <aside
            id="edit-controls"
            aria-label={translate('Nastavenia obrázka a modelu', 'Picture and model settings')}
            className={`${sheet === 'edit' ? '' : 'hidden'} order-3 max-h-[48dvh] w-full shrink-0 overflow-y-auto overscroll-contain border-line bg-surface-0 lg:order-1 lg:block lg:max-h-none lg:w-80 lg:border-r`}
          >
            <ImagePanel />
            <ModeSwitch />
          </aside>
          <main className="order-1 min-h-0 min-w-0 flex-1 overflow-clip lg:order-2">
            <ViewportArea />
          </main>
          <nav
            aria-label={translate('Ovládanie náhľadu', 'Preview controls')}
            className="order-2 flex shrink-0 gap-2 border-t border-line bg-surface-1 px-3 py-1 lg:hidden"
          >
            {(
              [
                ['edit', translate('Úpravy', 'Edit')],
                ['output', translate('Tlač a export', 'Print & export')],
              ] as const
            ).map(([panel, label]) => (
              <button
                key={panel}
                type="button"
                aria-expanded={sheet === panel}
                aria-controls={`${panel}-controls`}
                onClick={() => setSheet((current) => (current === panel ? null : panel))}
                className={`min-h-11 flex-1 rounded-md px-2 text-sm ${sheet === panel ? 'bg-surface-2 text-ink-1' : 'text-ink-2'}`}
              >
                {label}
              </button>
            ))}
          </nav>
          <aside
            id="output-controls"
            aria-label={translate('Nastavenia projektu a tlače', 'Project and print settings')}
            className={`${sheet === 'output' ? '' : 'hidden'} order-3 max-h-[48dvh] w-full shrink-0 overflow-y-auto overscroll-contain border-line bg-surface-0 lg:block lg:max-h-none lg:w-80 lg:border-l`}
          >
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
  const translate = useTranslate();
  const preview = useAppStore((s) => s.preview);
  const final = useAppStore((s) => s.final);
  const mode = useAppStore((s) => s.renderMode);
  const light = useAppStore((s) => s.light);
  const previewBusy = useAppStore((s) => s.previewBusy);
  const finalBusy = useAppStore((s) => s.finalBusy);
  const params = useAppStore((s) => s.params);
  const set = useAppStore((s) => s.set);

  const studio = useAppStore((s) => s.mode);
  const chromaFinal = useAppStore(currentChromaFinal);
  const chromaPreview = useAppStore((s) => s.chromaPreview);
  const chroma = useAppStore((s) => s.chroma);
  const { tier, limited } = viewportTier(preview, final);
  const { tier: chromaTier, limited: chromaLimited } = viewportTier(chromaPreview, chromaFinal);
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
          <ViewportLimit limited={chromaLimited} hasPreview={chromaTier !== null} />
          {finalBusy && (
            <div className="rounded bg-surface-2 px-2 py-1 text-ink-2">
              {translate('Vytvára sa plná sieť…', 'Building full mesh…')}
            </div>
          )}
          {!finalBusy && previewBusy && (
            <div className="rounded bg-surface-2 px-2 py-1 text-ink-3">
              {translate('Náhľad…', 'Preview…')}
            </div>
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
        <ViewportLimit limited={limited} hasPreview={tier !== null} />
        {finalBusy && (
          <div className="rounded bg-surface-2 px-2 py-1 text-ink-2">
            {translate('Vytvára sa plná sieť…', 'Building full mesh…')}
          </div>
        )}
        {!finalBusy && previewBusy && (
          <div className="rounded bg-surface-2 px-2 py-1 text-ink-3">
            {translate('Náhľad…', 'Preview…')}
          </div>
        )}
        {!limited && !final && !finalBusy && preview && (
          <div className="rounded bg-surface-2 px-2 py-1 text-ink-3">
            Hrubý náhľad ({preview.result.triangleCount.toLocaleString()} tris)
          </div>
        )}
      </div>
    </div>
  );
}

function ViewportLimit({ limited, hasPreview }: { limited: boolean; hasPreview: boolean }) {
  const translate = useTranslate();
  return (
    <div role="status" className="empty:absolute">
      {limited && (
        <div className="rounded bg-surface-2 px-2 py-1 text-ink-2">
          {hasPreview
            ? translate(
                'Hrubý náhľad · export v plnom rozlíšení',
                'Coarse preview · full detail for export',
              )
            : translate('Sieť je príliš veľká na zobrazenie', 'Mesh too large to display')}
        </div>
      )}
    </div>
  );
}
