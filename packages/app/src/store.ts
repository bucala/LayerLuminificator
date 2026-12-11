import { create } from 'zustand';
import {
  BUILTIN_PROFILES,
  DEFAULT_LITHOPHANE,
  type EngineDiagnostics,
  type PrintProfile,
  type PrinterSettings,
  type LithophaneParams,
  type LithophaneResult,
  type PreparedImage,
} from '@ll/schemas';
import type { RenderMode, ViewportStats } from '@ll/viewport';
import { type Bounds, normalizeParams } from './derive';
import {
  applyProfile,
  findProfile,
  loadActiveProfileId,
  loadCustomProfiles,
  printerOf,
} from './profiles';

export interface LoadedImage {
  /** Increments per import; part of the build cache key. */
  id: number;
  name: string;
  prepared: PreparedImage;
  isDemo: boolean;
  /** Original file bytes, kept for project files; `null` for the built-in sample. */
  source: Uint8Array | null;
}

export interface TierResult {
  result: LithophaneResult;
  /** Parameters + image the mesh was built from. */
  key: string;
  params: LithophaneParams;
  /** Request → mesh on the UI thread, including worker transfer. */
  roundTripMs: number;
  bounds: Bounds;
}

export type ExportFormat = 'stl' | '3mf';

export interface LightSettings {
  cct: number;
  intensity: number;
}

export interface AppState {
  image: LoadedImage | null;
  params: LithophaneParams;
  /** Derive the sheet height from the crop so the picture is never stretched. */
  autoHeight: boolean;
  /** Build the full-resolution mesh automatically once edits settle. */
  autoRefine: boolean;
  preview: TierResult | null;
  final: TierResult | null;
  previewBusy: boolean;
  finalBusy: boolean;
  exporting: boolean;
  exportFormat: ExportFormat;
  importing: boolean;
  error: string | null;
  notice: string | null;
  renderMode: RenderMode;
  light: LightSettings;
  viewportStats: ViewportStats | null;
  diagnostics: EngineDiagnostics | null;
  /** Nozzle and layer height of the active print profile (possibly edited). */
  printer: PrinterSettings;
  /** Profile the current settings started from. */
  profileId: string;
  customProfiles: PrintProfile[];
  set: (patch: Partial<AppState>) => void;
  /** Applies a parameter edit and re-derives dependent values. */
  update: (recipe: (p: LithophaneParams) => LithophaneParams) => void;
  setAutoHeight: (on: boolean) => void;
}

const imageSize = (img: LoadedImage | null) =>
  img ? { width: img.prepared.preview.width, height: img.prepared.preview.height } : null;

const customProfiles = loadCustomProfiles();
const startProfile =
  findProfile(customProfiles, loadActiveProfileId() ?? '') ?? (BUILTIN_PROFILES[0] as PrintProfile);

export const useAppStore = create<AppState>((set, get) => ({
  image: null,
  params: applyProfile(DEFAULT_LITHOPHANE, startProfile),
  autoHeight: true,
  autoRefine: true,
  preview: null,
  final: null,
  previewBusy: false,
  finalBusy: false,
  exporting: false,
  exportFormat: '3mf',
  importing: false,
  error: null,
  notice: null,
  renderMode: 'backlight',
  light: { cct: 2700, intensity: 1.4 },
  viewportStats: null,
  diagnostics: null,
  printer: printerOf(startProfile),
  profileId: startProfile.id,
  customProfiles,
  set: (patch) => set(patch),
  update: (recipe) => {
    const s = get();
    set({ params: normalizeParams(recipe(s.params), imageSize(s.image), s.autoHeight) });
  },
  setAutoHeight: (on) => {
    const s = get();
    set({ autoHeight: on, params: normalizeParams(s.params, imageSize(s.image), on) });
  },
}));

export function buildKey(s: Pick<AppState, 'image' | 'params'>): string {
  return `${s.image?.id ?? 0}:${JSON.stringify(s.params)}`;
}
