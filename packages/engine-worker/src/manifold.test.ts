import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import * as ll from '@ll/engine-wasm';
import Module from 'manifold-3d';
import { createEngineCore } from './core';
import { runManifoldSpike } from './manifold';

const require = createRequire(import.meta.url);

beforeAll(() => {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
});

describe('runManifoldSpike', () => {
  it('produces watertight booleans that our validator accepts', async () => {
    const result = await runManifoldSpike(createEngineCore(ll), () => Module());
    expect(result.error).toBeUndefined();
    expect(result.cases.map((c) => c.name)).toEqual(['cube minus sphere', 'relief + tab union']);
    for (const c of result.cases) {
      expect(c.status).toBe('NoError');
      expect(c.validatorWatertight).toBe(true);
      expect(c.ok).toBe(true);
    }
    const cut = result.cases[0]!;
    // 20 mm cube minus a radius-12 sphere: only the eight corners remain.
    expect(cut.volume).toBeGreaterThan(0);
    expect(cut.volume).toBeLessThan(20 ** 3);
  }, 30_000);
});
