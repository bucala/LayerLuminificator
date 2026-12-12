import { isAbortError, LatestOnly, type EngineClient } from '@ll/engine-client';
import type { FileTypeFilter, PlatformAdapter } from '@ll/platform';
import {
  DEFAULT_IMAGE_ADJUST,
  LithophaneParamsSchema,
  migrateProject,
  PROJECT_DOCUMENT,
  PROJECT_FORMAT,
  PROJECT_VERSION,
  type ArchiveEntry,
  type ChromaParams,
  type ColoredPart,
  type ExportPart,
  type LithophaneParams,
  type ProjectFile,
} from '@ll/schemas';
import { WEDGE_STEPS, wedgeLayers, wedgeLayout, wedgeParams } from './calibration';
import { invalidChromaReason, previewChromaParams } from './chromaDerive';
import { meshBounds, previewParams } from './derive';
import { hintsAsText, slicerHints } from './hints';
import { heightfieldMesh, PRUSA_SWAP_PATH, prusaSwapXml, solveSwap, swapSchedule } from './swap';
import { findProfile, saveActiveProfileId, saveCustomProfiles } from './profiles';
import {
  buildChromaKey,
  buildKey,
  useAppStore,
  type ChromaAlphas,
  type ChromaTier,
  type ExportFormat,
  type TierResult,
} from './store';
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

const ZIP_FILTER: FileTypeFilter = {
  description: 'ZIP archive of STL parts',
  mime: 'application/zip',
  extensions: ['zip'],
};

function printNotes(title: string, partNames: string[], hints: string): string {
  return [
    `# ${title}`,
    '',
    'Parts in this archive (shared bed coordinates, one STL each):',
    '',
    ...partNames.map((n) => `- ${n}`),
    '',
    '## Slicer settings',
    '',
    hints,
    '',
  ].join('\n');
}
export const PROJECT_FILTER: FileTypeFilter = {
  description: 'LayerLuminificator project',
  mime: 'application/zip',
  extensions: ['llproj'],
};

/** File name without extension, reduced to characters safe on every platform. */
function safeBase(name: string, fallback: string): string {
  return name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '-') || fallback;
}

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
      if (
        s.params !== prev.params ||
        s.image !== prev.image ||
        s.chroma !== prev.chroma ||
        s.mode !== prev.mode
      )
        this.#onChange();
      else if (s.autoRefine && !prev.autoRefine) this.#scheduleFinal();
    });
    if (this.#store.getState().image) this.#onChange();
  }
  dispose(): void {
    this.#unsubscribe?.();
    clearTimeout(this.#timer);
    this.#final.cancel();
  }

  async loadDemo(signal?: AbortSignal): Promise<void> {
    const prepared = await this.#engine.demoImage(1500, 1000, PREVIEW_IMAGE_SIDE);
    if (
      signal &&
      (signal.aborted || this.#store.getState().image || this.#store.getState().importing)
    )
      return;
    this.#setImage('Ukážkový obrázok', prepared, null);
  }

  async importBytes(name: string, bytes: Uint8Array): Promise<void> {
    const { set } = this.#store.getState();
    set({ importing: true, error: null });
    try {
      const prepared = await this.#engine.prepareImage(bytes, MAX_IMAGE_SIDE, PREVIEW_IMAGE_SIDE);
      this.#setImage(name, prepared, bytes);
    } catch (error) {
      set({ error: `Could not open ${name}: ${message(error)}` });
    } finally {
      set({ importing: false });
    }
  }

  #setImage(name: string, prepared: LoadedImageArg, source: Uint8Array | null): void {
    const s = this.#store.getState();
    s.set({
      image: { id: this.#nextImageId++, name, prepared, isDemo: source === null, source },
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
    s.updateChroma((p) => ({
      ...p,
      image: {
        ...p.image,
        crop: DEFAULT_IMAGE_ADJUST.crop,
        rotateQuarter: 0,
        rotateDeg: 0,
      },
    }));
    this.#store.getState().set({ chromaFinal: null });
  }

  /** Writes a `.llproj` archive: `project.json`, the original picture and the profile. */
  async saveProject(platform: PlatformAdapter, local = false): Promise<void> {
    const s = this.#store.getState();
    s.set({ error: null, notice: null });
    try {
      const entries: ArchiveEntry[] = [];
      let image: ProjectFile['image'] = null;
      if (s.image?.source) {
        const ext = /\.[a-z0-9]+$/i.exec(s.image.name)?.[0] ?? '';
        const path = `image/${safeBase(s.image.name, 'picture')}${ext}`;
        entries.push({ name: path, data: s.image.source });
        image = { name: s.image.name, path };
      }
      const doc: ProjectFile = {
        format: PROJECT_FORMAT,
        version: PROJECT_VERSION,
        savedAt: new Date().toISOString(),
        params: s.params,
        autoHeight: s.autoHeight,
        printer: s.printer,
        profile: findProfile(s.customProfiles, s.profileId),
        light: s.light,
        image,
        mode: s.mode,
        chroma: s.chroma,
      };
      entries.unshift({
        name: PROJECT_DOCUMENT,
        data: new TextEncoder().encode(JSON.stringify(doc, null, 2)),
      });
      const bytes = await this.#engine.packArchive(entries);
      if (local && platform.projectStorage) {
        await platform.projectStorage.write(bytes);
        s.set({ notice: 'Kópia uložená do prehliadača' });
        return;
      }
      const file = `${safeBase(s.image?.name ?? 'lithophane', 'lithophane')}.llproj`;
      const saved = await platform.saveFile(bytes, file, PROJECT_FILTER);
      if (saved.saved)
        this.#store.getState().set({ notice: `Projekt uložený: ${saved.path ?? file}` });
    } catch (error) {
      this.#store.getState().set({ error: `Could not save the project: ${message(error)}` });
    }
  }

  async openProject(platform: PlatformAdapter): Promise<void> {
    const file = await platform.openFile([PROJECT_FILTER]);
    if (file) await this.openProjectBytes(file.name, file.bytes);
  }

  async openLocalProject(platform: PlatformAdapter): Promise<void> {
    const { set } = this.#store.getState();
    set({ importing: true, error: null, notice: null });
    try {
      const file = await platform.projectStorage?.read();
      if (file) await this.openProjectBytes(file.name, file.bytes);
      else set({ notice: 'V prehliadači zatiaľ nie je uložená kópia' });
    } catch (error) {
      set({ error: `Could not read the browser copy: ${message(error)}` });
    } finally {
      set({ importing: false });
    }
  }

  async openProjectBytes(name: string, bytes: Uint8Array): Promise<void> {
    const { set } = this.#store.getState();
    set({ importing: true, error: null, notice: null });
    try {
      const entries = await this.#engine.unpackArchive(bytes);
      const docEntry = entries.find((e) => e.name === PROJECT_DOCUMENT);
      if (!docEntry) throw new Error('v archíve chýba project.json');
      const doc = migrateProject(JSON.parse(new TextDecoder().decode(docEntry.data)));
      if (doc.image) {
        const path = doc.image.path;
        const picture = entries.find((e) => e.name === path);
        if (!picture) throw new Error(`the picture ${path} is missing`);
        const prepared = await this.#engine.prepareImage(
          picture.data,
          MAX_IMAGE_SIDE,
          PREVIEW_IMAGE_SIDE,
        );
        this.#setImage(doc.image.name, prepared, picture.data);
      } else {
        await this.loadDemo();
      }
      const s = this.#store.getState();
      let { customProfiles, profileId } = s;
      if (doc.profile) {
        profileId = doc.profile.id;
        if (!findProfile(customProfiles, doc.profile.id)) {
          customProfiles = [...customProfiles, doc.profile];
          saveCustomProfiles(customProfiles);
        }
        saveActiveProfileId(profileId);
      }
      s.set({
        params: doc.params,
        autoHeight: doc.autoHeight,
        printer: doc.printer,
        light: doc.light,
        customProfiles,
        profileId,
        mode: doc.mode,
        chroma: doc.chroma,
      });
      // Separate update: the parameter change above clears notices.
      s.set({ notice: `Projekt otvorený: ${name}` });
    } catch (error) {
      set({ error: `Could not open ${name}: ${message(error)}` });
    } finally {
      set({ importing: false });
    }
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
    if (s.mode === 'chroma') return this.#runChromaPreview();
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
      const current = this.#store.getState();
      if (current.mode === 'mono' && buildKey(current) === key)
        current.set({ preview: tier, error: null });
    } catch (error) {
      const current = this.#store.getState();
      if (current.mode === 'mono' && buildKey(current) === key)
        current.set({ error: message(error) });
    } finally {
      this.#previewRunning = false;
      this.#store.getState().set({ previewBusy: false });
      if (this.#previewQueued) {
        this.#previewQueued = false;
        void this.#runPreview();
      }
    }
  }

  /** Builds (and validates) the full-resolution result for the active studio. */
  async refine(): Promise<TierResult | ChromaTier | null> {
    if (this.#store.getState().mode === 'chroma') return this.refineChroma();
    return this.refineMono();
  }

  /** Builds (and validates) the full-resolution lithophane mesh. */
  async refineMono(): Promise<TierResult | null> {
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
      const current = this.#store.getState();
      if (signal.aborted || current.mode !== 'mono' || buildKey(current) !== key) return null;
      current.set({ final: tier, error: null });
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

  async exportMesh(platform: PlatformAdapter, format: ExportFormat, share = false): Promise<void> {
    const { set } = this.#store.getState();
    set({ exporting: true, error: null, notice: null });
    try {
      const tier = await this.refineMono();
      if (!tier) return;
      const v = tier.result.validation;
      if (!v?.isWatertight) {
        set({ error: 'The mesh did not pass validation, so it was not exported.' });
        return;
      }
      const p = tier.params;
      const shape = p.shape.kind === 'curved' ? `curved ${p.shape.arcDeg}deg` : p.shape.kind;
      const base = safeBase(this.#store.getState().image?.name ?? 'lithophane', 'lithophane');
      const { positions, indices } = tier.result.mesh;
      const parts = tier.result.parts;
      const broken = parts.find((part) => part.validation && !part.validation.isWatertight);
      if (broken) {
        set({ error: `The ${broken.name} did not pass validation, so nothing was exported.` });
        return;
      }
      const stem = `${base}-${p.shape.kind}-${Math.round(p.widthMm)}x${Math.round(p.heightMm)}`;
      let bytes: Uint8Array;
      let file: string;
      let filter = FILTERS[format];
      if (parts.length === 0) {
        bytes =
          format === 'stl'
            ? await this.#engine.writeStl(
                positions,
                indices,
                `LayerLuminificator ${shape} ${p.widthMm}x${p.heightMm}mm`,
              )
            : await this.#engine.write3mf(positions, indices, `${base} (${shape} lithophane)`);
        file = `${stem}.${format}`;
      } else {
        const all: ExportPart[] = [
          { name: 'lithophane', positions, indices },
          ...parts.map((part) => ({
            name: part.name,
            positions: part.mesh.positions,
            indices: part.mesh.indices,
          })),
        ];
        if (format === '3mf') {
          bytes = await this.#engine.write3mfParts(all, `${base} (${shape} lithophane)`);
          file = `${stem}.3mf`;
        } else {
          const s = this.#store.getState();
          const notes = printNotes(
            `${base} (${shape} lithophane)`,
            all.map((part) => part.name),
            hintsAsText(slicerHints(p, v.signedVolume, s.printer)),
          );
          bytes = await this.#engine.writeStlZip(all, notes);
          file = `${stem}-stl.zip`;
          filter = ZIP_FILTER;
        }
      }
      await this.#deliverMesh(platform, file, bytes, filter, share);
    } catch (error) {
      set({ error: `Export zlyhal: ${message(error)}` });
    } finally {
      set({ exporting: false });
    }
  }
  async #runChromaPreview(): Promise<void> {
    const s = this.#store.getState();
    if (!s.image) return;
    const reason = invalidChromaReason(s.chroma);
    if (reason) {
      s.set({ error: reason });
      return;
    }
    const rgba = s.image.prepared.rgba;
    if (!rgba) {
      s.set({ error: 'This picture has no colour data; import it again.' });
      return;
    }
    this.#previewRunning = true;
    const key = buildChromaKey(s);
    const params = previewChromaParams(s.chroma);
    const started = performance.now();
    s.set({ previewBusy: true });
    try {
      const result = await this.#engine.buildChroma(rgba.data, rgba.width, rgba.height, params);
      const alphas = await measureChromaAlphas(this.#engine, params);
      const tier: ChromaTier = {
        result,
        key,
        params,
        roundTripMs: performance.now() - started,
        alphas,
      };
      const current = this.#store.getState();
      if (current.mode === 'chroma' && buildChromaKey(current) === key)
        current.set({ chromaPreview: tier, error: null });
    } catch (error) {
      const current = this.#store.getState();
      if (current.mode === 'chroma' && buildChromaKey(current) === key)
        current.set({ error: message(error) });
    } finally {
      this.#previewRunning = false;
      this.#store.getState().set({ previewBusy: false });
      if (this.#previewQueued) {
        this.#previewQueued = false;
        void this.#runPreview();
      }
    }
  }

  /** Builds (and validates) the full-resolution chromaphane bodies. */
  async refineChroma(): Promise<ChromaTier | null> {
    clearTimeout(this.#timer);
    const s = this.#store.getState();
    if (!s.image || invalidChromaReason(s.chroma)) return null;
    const rgba = s.image.prepared.rgba;
    if (!rgba) {
      s.set({ error: 'This picture has no colour data; import it again.' });
      return null;
    }
    const key = buildChromaKey(s);
    if (s.chromaFinal?.key === key) return s.chromaFinal;
    const signal = this.#final.next();
    this.#finalSignal = signal;
    const started = performance.now();
    s.set({ finalBusy: true });
    try {
      const result = await this.#engine.buildChroma(rgba.data, rgba.width, rgba.height, s.chroma, {
        validate: true,
        signal,
      });
      const alphas = await measureChromaAlphas(this.#engine, s.chroma);
      const tier: ChromaTier = {
        result,
        key,
        params: s.chroma,
        roundTripMs: performance.now() - started,
        alphas,
      };
      const current = this.#store.getState();
      if (signal.aborted || current.mode !== 'chroma' || buildChromaKey(current) !== key)
        return null;
      current.set({ chromaFinal: tier, error: null });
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

  /**
   * Chromaphane export: multi-material 3MF (one object per filament) or a ZIP
   * with one STL per filament. Bodies keep shared coordinates.
   */
  async exportChroma(
    platform: PlatformAdapter,
    format: ExportFormat,
    share = false,
  ): Promise<void> {
    const { set } = this.#store.getState();
    set({ exporting: true, error: null, notice: null });
    try {
      const tier = await this.refineChroma();
      if (!tier) return;
      const broken = tier.result.bodies.find((b) => !b.validation?.isWatertight);
      if (broken) {
        set({ error: `The ${broken.name} body did not pass validation, so nothing was exported.` });
        return;
      }
      const p = tier.params;
      const base = safeBase(this.#store.getState().image?.name ?? 'chromaphane', 'chromaphane');
      const stem = `${base}-chroma-${Math.round(p.widthMm)}x${Math.round(p.heightMm)}`;
      const title = `${base} (chromaphane ${p.widthMm}x${p.heightMm}mm)`;
      const bodies: ColoredPart[] = tier.result.bodies.map((b) => ({
        name: b.name,
        color: b.color,
        positions: b.positions,
        indices: b.indices,
      }));
      let bytes: Uint8Array;
      let file: string;
      let filter: FileTypeFilter;
      if (format === '3mf') {
        bytes = await this.#engine.writeChroma3mf(
          bodies,
          title,
          this.#store.getState().chromaVendor,
        );
        file = `${stem}.3mf`;
        filter = FILTERS['3mf'];
      } else {
        const notes = printNotes(
          title,
          bodies.map((b) => b.name),
          chromaHints(p, tier.result.whiteLayers),
        );
        bytes = await this.#engine.writeStlZip(
          bodies.map((b) => ({ name: b.name, positions: b.positions, indices: b.indices })),
          notes,
        );
        file = `${stem}-stl.zip`;
        filter = ZIP_FILTER;
      }
      await this.#deliverMesh(platform, file, bytes, filter, share);
    } catch (error) {
      set({ error: `Export zlyhal: ${message(error)}` });
    } finally {
      set({ exporting: false });
    }
  }
  async #deliverMesh(
    platform: PlatformAdapter,
    file: string,
    bytes: Uint8Array,
    filter: FileTypeFilter,
    share: boolean,
  ): Promise<void> {
    if (share) {
      if (!platform.shareFile)
        throw new Error('Zdieľanie súborov nie je na tejto platforme dostupné');
      await platform.shareFile(bytes, file);
      return;
    }
    const saved = await platform.saveFile(bytes, file, filter);
    if (saved.saved) {
      const mb = (bytes.length / 1e6).toFixed(1);
      this.#store.getState().set({ notice: `Saved ${saved.path ?? file} (${mb} MB)` });
    }
  }

  async exportSwap(platform: PlatformAdapter): Promise<void> {
    const { set } = this.#store.getState();
    set({ exporting: true, error: null, notice: null });
    try {
      const tier = await this.refineChroma();
      if (!tier) return;
      const {
        params: p,
        result: { layers, grid, whiteLayers },
        alphas,
      } = tier;
      const { boundaries, tops } = solveSwap(layers, alphas, p.order, p.maxMm, p.layerHeightMm);
      const top = tops.reduce((max, value) => Math.max(max, value), 0);
      const whiteMm = whiteLayers * p.layerHeightMm;
      const mesh = heightfieldMesh(tops, grid.width, grid.height, p.widthMm, p.heightMm, whiteMm);
      const notes = swapSchedule(
        p.order,
        p.order.map((c) => p.filaments[c].name),
        p.white.name,
        whiteMm,
        boundaries,
        p.layerHeightMm,
        top,
      );
      const base = safeBase(this.#store.getState().image?.name ?? 'chromaphane', 'chromaphane');
      const colors = p.order.map((c) => p.filaments[c].color);
      const encode = new TextEncoder();
      const project = await this.#engine.writeChroma3mf(
        [{ name: 'swap-relief', color: p.white.color, ...mesh }],
        'Single-extruder chromaphane',
        'prusa',
        [
          {
            name: PRUSA_SWAP_PATH,
            data: encode.encode(prusaSwapXml(colors, whiteMm, boundaries, p.layerHeightMm, top)),
          },
        ],
      );
      const stl = await this.#engine.writeStl(
        mesh.positions,
        mesh.indices,
        'Single-extruder chromaphane',
      );
      const bytes = await this.#engine.packArchive([
        { name: 'swap-relief.3mf', data: project },
        { name: 'swap-relief.stl', data: stl },
        { name: 'print-notes.md', data: encode.encode(notes) },
      ]);
      const file = `${base}-single-extruder.zip`;
      const saved = await platform.saveFile(bytes, file, ZIP_FILTER);
      if (saved.saved) set({ notice: `Saved ${saved.path ?? file}` });
    } catch (error) {
      set({ error: `Export zlyhal: ${message(error)}` });
    } finally {
      set({ exporting: false });
    }
  }

  /** Exports the calibration step wedge for the current filament set. */
  async exportCalibration(platform: PlatformAdapter, format: ExportFormat): Promise<void> {
    const { set } = this.#store.getState();
    set({ exporting: true, error: null, notice: null });
    try {
      const p = wedgeParams(this.#store.getState().chroma);
      const layout = wedgeLayout(p.pixelMm);
      const layers = wedgeLayers(layout);
      const result = await this.#engine.buildChromaLattice(
        layers,
        layout.gridWidth,
        layout.gridHeight,
        p,
      );
      const bodies: ColoredPart[] = result.bodies.map((b) => ({
        name: b.name,
        color: b.color,
        positions: b.positions,
        indices: b.indices,
      }));
      const title = `LayerLuminificator calibration wedge (steps ${WEDGE_STEPS.join('/')} layers at ${p.layerHeightMm} mm)`;
      let bytes: Uint8Array;
      let file: string;
      let filter: FileTypeFilter;
      if (format === '3mf') {
        bytes = await this.#engine.writeChroma3mf(
          bodies,
          title,
          this.#store.getState().chromaVendor,
        );
        file = 'calibration-wedge.3mf';
        filter = FILTERS['3mf'];
      } else {
        const notes = printNotes(
          title,
          bodies.map((b) => b.name),
          [
            'Print face-down as exported, 100% infill, no supports.',
            `Use the same filaments and layer height (${p.layerHeightMm} mm) as in the app.`,
            'Rows top to bottom: C, M, Y, K; steps left to right: ' +
              WEDGE_STEPS.join(', ') +
              ' layers.',
          ].join('\n'),
        );
        bytes = await this.#engine.writeStlZip(
          bodies.map((b) => ({ name: b.name, positions: b.positions, indices: b.indices })),
          notes,
        );
        file = 'calibration-wedge-stl.zip';
        filter = ZIP_FILTER;
      }
      const saved = await platform.saveFile(bytes, file, filter);
      if (saved.saved) set({ notice: `Saved ${saved.path ?? file}` });
    } catch (error) {
      set({ error: `Export zlyhal: ${message(error)}` });
    } finally {
      set({ exporting: false });
    }
  }
}
/**
 * Absorption of every filament per channel, measured through the engine's own
 * transmission model so the preview shader matches the exported geometry.
 */
async function measureChromaAlphas(engine: EngineClient, p: ChromaParams): Promise<ChromaAlphas> {
  const h = p.layerHeightMm;
  const samples = new Uint8Array(5 * 4);
  samples[4] = 1; // c
  samples[9] = 1; // m
  samples[14] = 1; // y
  samples[19] = 1; // k
  const probe = { ...p, whiteMm: 0.2 };
  const probeWhiteMm = Math.round(probe.whiteMm / h + 1e-10) * h;
  const t = await engine.chromaTransmission(probe, samples);
  const ln = (a: number, b: number) => Math.log(a / b) / h;
  const pick = (i: number): [number, number, number] => [t[i * 3]!, t[i * 3 + 1]!, t[i * 3 + 2]!];
  const [w0r, w0g, w0b] = pick(0);
  const alpha = (i: number): [number, number, number] => [
    ln(w0r, t[i * 3]!),
    ln(w0g, t[i * 3 + 1]!),
    ln(w0b, t[i * 3 + 2]!),
  ];
  const w: [number, number, number] = [
    -Math.log(w0r) / probeWhiteMm,
    -Math.log(w0g) / probeWhiteMm,
    -Math.log(w0b) / probeWhiteMm,
  ];
  return { c: alpha(1), m: alpha(2), y: alpha(3), k: alpha(4), w };
}

function chromaHints(p: ChromaParams, whiteLayers: number): string {
  return [
    `Orientation: keep as exported, front (viewing) face on the bed; all bodies share coordinates, do not move them apart`,
    `Layer height: ${p.layerHeightMm} mm (the colour layers are quantised to it)`,
    `Stacking from the bed: ${p.order.join(', ').toUpperCase()}, then white (${whiteLayers} layers)`,
    `Filament assignment: cyan = ${p.filaments.c.name}, magenta = ${p.filaments.m.name}, yellow = ${p.filaments.y.name}, black = ${p.filaments.k.name}, white = ${p.white.name}`,
    'Walls and infill: 100% infill, or 4+ wall loops; every region must print solid',
    'Supports: none',
  ].join('\n');
}
type LoadedImageArg =
  Parameters<EngineClient['demoImage']> extends never
    ? never
    : Awaited<ReturnType<EngineClient['demoImage']>>;
