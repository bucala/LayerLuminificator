import { isAbortError, LatestOnly, type EngineClient } from '@ll/engine-client';
import type { FileTypeFilter, PlatformAdapter } from '@ll/platform';
import { DEFAULT_IMAGE_ADJUST, LithophaneParamsSchema, type LithophaneParams } from '@ll/schemas';
import { meshBounds, previewParams } from './derive';
import { buildKey, useAppStore, type ExportFormat, type TierResult } from './store';

/** Longest side kept from imported pictures; enough for 0.1 mm pitch at 400 mm. */
export const MAX_IMAGE_SIDE = 4096;
/** Picture size for live previews and the crop editor. */
export const PREVIEW_IMAGE_SIDE = 768;
/** Idle time after the last edit before the full-resolution mesh is built. */
export const REFINE_DELAY_MS = 700;

const FILTERS = {
  stl: { description: 'STL mesh', mime: 'model/stl', extensions: ['stl'] },
  '3mf': {
    description: '3MF model',
    mime: 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml',
    extensions: ['3mf'],
  },
} satisfies Record<ExportFormat, FileTypeFilter>;

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function invalidReason(p: LithophaneParams): string | null {
  const r = LithophaneParamsSchema.safeParse(p);
  return r.success
    ? null
    : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}

/**
 * Two-tier build scheduling. The preview tier (coarse pitch, small picture)
 * runs on every edit, coalescing bursts so at most one is in flight. The final
 * tier runs once edits settle, and a newer edit cancels it.
 */
export class BuildPipeline {
  readonly #engine: EngineClient;
  readonly #store = useAppStore;
  #previewRunning = false;
  #previewQueued = false;
  readonly #final = new LatestOnly();
  #finalSignal: AbortSignal | null = null;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #unsubscribe: (() => void) | undefined;
  #nextImageId = 1;

  constructor(engine: EngineClient) {
    this.#engine = engine;
  }

  start(): void {
    this.#unsubscribe = this.#store.subscribe((s, prev) => {
      if (s.params !== prev.params || s.image !== prev.image) this.#onChange();
      else if (s.autoRefine && !prev.autoRefine) this.#scheduleFinal();
    });
    if (this.#store.getState().image) this.#onChange();
  }

  dispose(): void {
    this.#unsubscribe?.();
    clearTimeout(this.#timer);
    this.#final.cancel();
  }

  async loadDemo(): Promise<void> {
    const prepared = await this.#engine.demoImage(1500, 1000, PREVIEW_IMAGE_SIDE);
    this.#setImage('Sample picture', prepared, true);
  }

  async importBytes(name: string, bytes: Uint8Array): Promise<void> {
    const { set } = this.#store.getState();
    set({ importing: true, error: null });
    try {
      const prepared = await this.#engine.prepareImage(bytes, MAX_IMAGE_SIDE, PREVIEW_IMAGE_SIDE);
      this.#setImage(name, prepared, false);
    } catch (error) {
      set({ error: `Could not open ${name}: ${message(error)}` });
    } finally {
      set({ importing: false });
    }
  }

  #setImage(name: string, prepared: LoadedImageArg, isDemo: boolean): void {
    const s = this.#store.getState();
    s.set({
      image: { id: this.#nextImageId++, name, prepared, isDemo },
      final: null,
      notice: null,
    });
    // A new picture starts with a full-frame crop; tone settings carry over.
    s.update((p) => ({
      ...p,
      image: {
        ...p.image,
        crop: DEFAULT_IMAGE_ADJUST.crop,
        rotateQuarter: 0,
        rotateDeg: 0,
      },
    }));
  }

  #onChange(): void {
    this.#store.getState().set({ notice: null });
    this.#schedulePreview();
    this.#final.cancel();
    this.#store.getState().set({ finalBusy: false });
    this.#scheduleFinal();
  }

  #scheduleFinal(): void {
    clearTimeout(this.#timer);
    if (!this.#store.getState().autoRefine) return;
    this.#timer = setTimeout(() => void this.refine(), REFINE_DELAY_MS);
  }

  #schedulePreview(): void {
    if (this.#previewRunning) {
      this.#previewQueued = true;
      return;
    }
    void this.#runPreview();
  }

  async #runPreview(): Promise<void> {
    const s = this.#store.getState();
    if (!s.image) return;
    const reason = invalidReason(s.params);
    if (reason) {
      s.set({ error: reason });
      return;
    }
    this.#previewRunning = true;
    const key = buildKey(s);
    const params = previewParams(s.params);
    const started = performance.now();
    s.set({ previewBusy: true });
    try {
      const result = await this.#engine.buildLithophane(s.image.prepared.preview, params);
      const tier: TierResult = {
        result,
        key,
        params,
        roundTripMs: performance.now() - started,
        bounds: meshBounds(result.mesh.positions),
      };
      this.#store.getState().set({ preview: tier, error: null });
    } catch (error) {
      this.#store.getState().set({ error: message(error) });
    } finally {
      this.#previewRunning = false;
      this.#store.getState().set({ previewBusy: false });
      if (this.#previewQueued) {
        this.#previewQueued = false;
        void this.#runPreview();
      }
    }
  }

  /** Builds (and validates) the full-resolution mesh for the current state. */
  async refine(): Promise<TierResult | null> {
    clearTimeout(this.#timer);
    const s = this.#store.getState();
    if (!s.image || invalidReason(s.params)) return null;
    const key = buildKey(s);
    if (s.final?.key === key) return s.final;
    const signal = this.#final.next();
    this.#finalSignal = signal;
    const started = performance.now();
    s.set({ finalBusy: true });
    try {
      const result = await this.#engine.buildLithophane(s.image.prepared.full, s.params, {
        validate: true,
        signal,
      });
      const tier: TierResult = {
        result,
        key,
        params: s.params,
        roundTripMs: performance.now() - started,
        bounds: meshBounds(result.mesh.positions),
      };
      if (buildKey(this.#store.getState()) === key) this.#store.getState().set({ final: tier });
      return tier;
    } catch (error) {
      if (!isAbortError(error)) this.#store.getState().set({ error: message(error) });
      return null;
    } finally {
      if (this.#finalSignal === signal) {
        this.#finalSignal = null;
        this.#store.getState().set({ finalBusy: false });
      }
    }
  }

  async exportMesh(platform: PlatformAdapter, format: ExportFormat): Promise<void> {
    const { set } = this.#store.getState();
    set({ exporting: true, error: null, notice: null });
    try {
      const tier = await this.refine();
      if (!tier) return;
      const v = tier.result.validation;
      if (!v?.isWatertight) {
        set({ error: 'The mesh did not pass validation, so it was not exported.' });
        return;
      }
      const p = tier.params;
      const shape = p.shape.kind === 'curved' ? `curved ${p.shape.arcDeg}deg` : p.shape.kind;
      const name = this.#store.getState().image?.name ?? 'lithophane';
      const base = name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-') || 'lithophane';
      const { positions, indices } = tier.result.mesh;
      const bytes =
        format === 'stl'
          ? await this.#engine.writeStl(
              positions,
              indices,
              `LayerLuminificator ${shape} ${p.widthMm}x${p.heightMm}mm`,
            )
          : await this.#engine.write3mf(positions, indices, `${base} (${shape} lithophane)`);
      const file = `${base}-${p.shape.kind}-${Math.round(p.widthMm)}x${Math.round(p.heightMm)}.${format}`;
      const saved = await platform.saveFile(bytes, file, FILTERS[format]);
      if (saved.saved) {
        const mb = (bytes.length / 1e6).toFixed(1);
        set({ notice: `Saved ${saved.path ?? file} (${mb} MB)` });
      }
    } catch (error) {
      set({ error: `Export failed: ${message(error)}` });
    } finally {
      set({ exporting: false });
    }
  }
}

type LoadedImageArg =
  Parameters<EngineClient['demoImage']> extends never
    ? never
    : Awaited<ReturnType<EngineClient['demoImage']>>;
