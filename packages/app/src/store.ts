import { create } from 'zustand';
import {
  DEFAULT_TEST_SHEET,
  type BuildTimings,
  type EngineDiagnostics,
  type ManifoldSpikeResult,
  type MeshPayload,
  type TestSheetParams,
  type ValidationReport,
} from '@ll/schemas';
import type { RenderMode, ViewportStats } from '@ll/viewport';

export interface BuildSummary {
  triangleCount: number;
  vertexCount: number;
  timings: BuildTimings;
  /** Request → mesh received on the UI thread, including worker transfer. */
  roundTripMs: number;
  validation: ValidationReport | null;
}

export interface AppState {
  params: TestSheetParams;
  validate: boolean;
  status: 'idle' | 'building' | 'error';
  error: string | null;
  mesh: MeshPayload | null;
  summary: BuildSummary | null;
  renderMode: RenderMode;
  viewportStats: ViewportStats | null;
  diagnostics: EngineDiagnostics | null;
  spike: ManifoldSpikeResult | null;
  spikeRunning: boolean;
  set: (patch: Partial<AppState>) => void;
  setParam: <K extends keyof TestSheetParams>(key: K, value: TestSheetParams[K]) => void;
}

export const useAppStore = create<AppState>((set) => ({
  params: DEFAULT_TEST_SHEET,
  validate: true,
  status: 'idle',
  error: null,
  mesh: null,
  summary: null,
  renderMode: 'shaded',
  viewportStats: null,
  diagnostics: null,
  spike: null,
  spikeRunning: false,
  set: (patch) => set(patch),
  setParam: (key, value) => set((s) => ({ params: { ...s.params, [key]: value } })),
}));
