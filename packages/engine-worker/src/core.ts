import {
  TestSheetParamsSchema,
  ValidationReportSchema,
  type BuildResult,
  type TestSheetParams,
  type ValidationReport,
} from '@ll/schemas';
import type * as Wasm from '@ll/engine-wasm';

/** The subset of the generated bindings the engine uses (lets tests inject the module). */
export type WasmBindings = Pick<
  typeof Wasm,
  'buildTestSheet' | 'buildSheetFromLuma' | 'validateMesh' | 'engineVersion'
>;

export interface EngineCore {
  version(): string;
  buildTestSheet(params: TestSheetParams, options?: { validate?: boolean }): BuildResult;
  validate(positions: Float32Array, indices: Uint32Array): ValidationReport;
}

/**
 * Environment-agnostic engine facade. The browser worker and the Node CLI
 * (`tools/llgen`) both wrap this, so golden tests exercise production code.
 */
export function createEngineCore(ll: WasmBindings): EngineCore {
  const validate = (positions: Float32Array, indices: Uint32Array) =>
    ValidationReportSchema.parse(ll.validateMesh(positions, indices));

  return {
    version: () => ll.engineVersion(),
    validate,
    buildTestSheet(params, options = {}) {
      const p = TestSheetParamsSchema.parse(params);
      const t0 = performance.now();
      const buffers = ll.buildTestSheet(p.widthMm, p.heightMm, p.pitch, p.tMin, p.tMax);
      const t1 = performance.now();
      let mesh;
      let triangleCount;
      try {
        triangleCount = buffers.triangleCount();
        mesh = {
          positions: buffers.takePositions(),
          indices: buffers.takeIndices(),
          thickness: buffers.takeThickness(),
        };
      } finally {
        buffers.free();
      }
      const t2 = performance.now();
      const validation = options.validate ? validate(mesh.positions, mesh.indices) : null;
      const t3 = performance.now();
      return {
        mesh,
        triangleCount,
        validation,
        timings: { meshMs: t1 - t0, copyMs: t2 - t1, validateMs: t3 - t2 },
      };
    },
  };
}

// Minimal module using a v128 instruction; validates only where WASM SIMD is supported.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

export function detectWasmSimd(): boolean {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}
