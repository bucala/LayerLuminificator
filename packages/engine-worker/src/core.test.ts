import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import * as ll from '@ll/engine-wasm';
import { createEngineCore, detectWasmSimd } from './core';

const require = createRequire(import.meta.url);

beforeAll(() => {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
});

describe('createEngineCore', () => {
  it('builds a watertight test sheet with the expected size', () => {
    const engine = createEngineCore(ll);
    const r = engine.buildTestSheet(
      { widthMm: 10, heightMm: 5, pitch: 0.5, tMin: 0.8, tMax: 3 },
      { validate: true },
    );
    // 21 x 11 nodes: 2 faces of 2*20*10 triangles plus 4*(20+10) wall triangles.
    expect(r.triangleCount).toBe(2 * 2 * 20 * 10 + 4 * 30);
    expect(r.mesh.indices.length).toBe(r.triangleCount * 3);
    expect(r.mesh.positions.length).toBe(2 * 21 * 11 * 3);
    expect(r.validation?.isWatertight).toBe(true);
    expect(r.validation?.genus).toBe(0);
  });

  it('rejects invalid parameters before calling the engine', () => {
    const engine = createEngineCore(ll);
    expect(() =>
      engine.buildTestSheet({ widthMm: 10, heightMm: 5, pitch: 0.5, tMin: 3, tMax: 1 }),
    ).toThrow();
  });

  it('detects a broken mesh', () => {
    const engine = createEngineCore(ll);
    const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const report = engine.validate(positions, new Uint32Array([0, 1, 2]));
    expect(report.isWatertight).toBe(false);
    expect(report.boundaryEdges).toBe(3);
  });

  it('reports SIMD support as a boolean', () => {
    expect(typeof detectWasmSimd()).toBe('boolean');
  });
});
