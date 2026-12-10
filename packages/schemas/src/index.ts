import { z } from 'zod';

/** Parameters for the synthetic flat test sheet used by Phase 0 spikes and golden tests. */
export const TestSheetParamsSchema = z
  .object({
    widthMm: z.number().positive().max(1000),
    heightMm: z.number().positive().max(1000),
    pitch: z.number().min(0.05).max(2),
    tMin: z.number().positive(),
    tMax: z.number().positive(),
  })
  .refine((p) => p.tMax > p.tMin, { message: 'tMax must be greater than tMin', path: ['tMax'] });

export type TestSheetParams = z.infer<typeof TestSheetParamsSchema>;

export const DEFAULT_TEST_SHEET: TestSheetParams = {
  widthMm: 100,
  heightMm: 75,
  pitch: 0.2,
  tMin: 0.8,
  tMax: 3.0,
};

/** Mirrors `ll_core::ValidationReport` (serialised in camelCase). */
export const ValidationReportSchema = z.object({
  vertexCount: z.number().int().nonnegative(),
  triangleCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
  boundaryEdges: z.number().int().nonnegative(),
  nonManifoldEdges: z.number().int().nonnegative(),
  inconsistentEdges: z.number().int().nonnegative(),
  degenerateTriangles: z.number().int().nonnegative(),
  duplicateTriangles: z.number().int().nonnegative(),
  invalidIndices: z.number().int().nonnegative(),
  nonFiniteVertices: z.number().int().nonnegative(),
  shells: z.number().int().nonnegative(),
  eulerCharacteristic: z.number().int(),
  genus: z.number().int().nullable(),
  signedVolume: z.number(),
  isWatertight: z.boolean(),
});

export type ValidationReport = z.infer<typeof ValidationReportSchema>;

export interface MeshPayload {
  /** xyz interleaved, mm, Z-up. */
  positions: Float32Array;
  /** Three per triangle, CCW seen from outside. */
  indices: Uint32Array;
  /** Per-vertex thickness in mm. */
  thickness: Float32Array;
}

export interface BuildTimings {
  meshMs: number;
  copyMs: number;
  validateMs: number;
}

export interface BuildResult {
  mesh: MeshPayload;
  triangleCount: number;
  timings: BuildTimings;
  validation: ValidationReport | null;
}

export interface EngineDiagnostics {
  engineVersion: string;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  hardwareConcurrency: number;
  wasmSimd: boolean;
}

export interface ManifoldSpikeCase {
  name: string;
  /** Manifold reported `NoError` and our own validator agrees the output is watertight. */
  ok: boolean;
  status: string;
  inputTriangles: number;
  outputTriangles: number;
  genus: number;
  volume: number;
  elapsedMs: number;
  validatorWatertight: boolean;
}

export interface ManifoldSpikeResult {
  loadMs: number;
  cases: ManifoldSpikeCase[];
  error?: string;
}

/** API exposed by each engine worker. */
export interface EngineApi {
  diagnostics(): Promise<EngineDiagnostics>;
  buildTestSheet(params: TestSheetParams, options?: { validate?: boolean }): Promise<BuildResult>;
  manifoldSpike(): Promise<ManifoldSpikeResult>;
}
