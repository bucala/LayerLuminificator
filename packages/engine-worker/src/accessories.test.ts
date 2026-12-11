import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import * as ll from '@ll/engine-wasm';
import Module from 'manifold-3d';
import type { ManifoldToplevel } from 'manifold-3d';
import {
  DEFAULT_LIGHT_BOX,
  DEFAULT_LITHOPHANE,
  DEFAULT_SPIDER,
  type LithophaneParams,
} from '@ll/schemas';
import { boundsOf, buildAccessories, needsAccessories, shadeTopInnerRadius } from './accessories';
import { createEngineCore } from './core';

const require = createRequire(import.meta.url);
let wasm: ManifoldToplevel;

beforeAll(async () => {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
  wasm = await Module();
  wasm.setup();
});

const box: LithophaneParams = {
  ...DEFAULT_LITHOPHANE,
  widthMm: 60,
  heightMm: 40,
  pitch: 0.4,
  shape: DEFAULT_LIGHT_BOX,
};

function build(p: LithophaneParams) {
  const engine = createEngineCore(ll);
  const img = engine.demoImage(120, 80, 16);
  const r = engine.buildLithophane(img.full, p, { validate: true });
  const bounds = boundsOf(r.mesh.positions);
  return { r, bounds, parts: buildAccessories(wasm, engine, p, bounds, true) };
}

describe('buildAccessories', () => {
  it('builds a 5-sided light box: panel, housing, lid and diffuser, all watertight', () => {
    const { r, bounds, parts } = build(box);
    expect(r.validation?.isWatertight).toBe(true);
    expect(parts.map((p) => p.name)).toEqual(['housing', 'lid', 'diffuser']);
    let left = bounds.max[0];
    for (const part of parts) {
      expect(part.validation?.isWatertight).toBe(true);
      expect(part.validation?.signedVolume).toBeGreaterThan(0);
      const b = boundsOf(part.mesh.positions);
      expect(b.min[2]).toBeCloseTo(0, 4);
      expect(b.min[0]).toBeGreaterThan(left);
      left = b.max[0];
    }
    const housing = boundsOf(parts[0]!.mesh.positions);
    // Panel width plus clearance and two walls; floor seat lowers the panel 1.5 mm.
    expect(housing.max[0] - housing.min[0]).toBeCloseTo(60 + 0.6 + 2 * 2.4, 3);
    expect(housing.max[2]).toBeCloseTo(3 - 1.5 + 40, 3);
    expect(housing.max[1] - housing.min[1]).toBeCloseTo(40, 3);
  });

  it('builds a 4-sided box without lid, diffuser or LED channel', () => {
    const { parts } = build({
      ...box,
      shape: { ...DEFAULT_LIGHT_BOX, sides: 4, diffuser: false, ledChannel: false },
    });
    expect(parts.map((p) => p.name)).toEqual(['housing']);
    expect(parts[0]?.validation?.isWatertight).toBe(true);
    expect(parts[0]?.validation?.genus).toBe(0);
  });

  it('rejects a light box too shallow for its grooves', () => {
    expect(() =>
      build({ ...box, shape: { ...DEFAULT_LIGHT_BOX, depthMm: 25, wallMm: 6 } }),
    ).toThrow(/shallow/);
  });

  it('builds a lampshade spider that fits the top opening', () => {
    const shade: LithophaneParams = {
      ...DEFAULT_LITHOPHANE,
      widthMm: 251.3,
      heightMm: 30,
      pitch: 0.5,
      shape: {
        kind: 'lampshade',
        topDiameterMm: 80,
        bottomDiameterMm: 80,
        reliefInside: true,
        spider: { ...DEFAULT_SPIDER, kind: 'e27', spokes: 4 },
      },
    };
    expect(needsAccessories(shade)).toBe(true);
    const { parts } = build(shade);
    expect(parts.map((p) => p.name)).toEqual(['spider']);
    const spider = parts[0]!;
    expect(spider.validation?.isWatertight).toBe(true);
    // Four openings between the spokes plus the hub hole.
    expect(spider.validation?.genus).toBe(5);
    const b = boundsOf(spider.mesh.positions);
    expect(b.max[0] - b.min[0]).toBeCloseTo(80, 0);
    expect(b.max[2] - b.min[2]).toBeCloseTo(6, 3);
    expect(shadeTopInnerRadius(shade, shade.shape as never)).toBeCloseTo(40 - 3, 6);
    expect(
      needsAccessories({ ...shade, shape: { ...shade.shape, spider: DEFAULT_SPIDER } as never }),
    ).toBe(false);
  });

  it('rejects a spider whose fitting does not fit the opening', () => {
    const shade: LithophaneParams = {
      ...DEFAULT_LITHOPHANE,
      widthMm: 125.7,
      heightMm: 30,
      pitch: 0.5,
      shape: {
        kind: 'lampshade',
        topDiameterMm: 40,
        bottomDiameterMm: 40,
        reliefInside: true,
        spider: { ...DEFAULT_SPIDER, kind: 'e27' },
      },
    };
    expect(() => build(shade)).toThrow(/too small/);
  });
});
