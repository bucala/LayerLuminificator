import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import * as ll from '@ll/engine-wasm';
import { DEFAULT_CHROMA, DEFAULT_LITHOPHANE, type LithophaneParams } from '@ll/schemas';
import { createEngineCore, detectWasmSimd } from './core';

const require = createRequire(import.meta.url);

beforeAll(() => {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
});

const small: LithophaneParams = { ...DEFAULT_LITHOPHANE, widthMm: 30, heightMm: 20, pitch: 0.25 };

describe('createEngineCore', () => {
  it('builds printable colour bodies and preserves them in registered 3MF and STL ZIP exports', () => {
    const engine = createEngineCore(ll);
    const p = { ...DEFAULT_CHROMA, widthMm: 10, heightMm: 10, pixelMm: 1 };
    const rgba = new Uint8Array(4 * 10 * 10);
    for (let i = 0; i < rgba.length; i += 4) rgba.set([28, 190, 201, 255], i);
    const r = engine.buildChroma(rgba, 10, 10, p, { validate: true });
    expect(r.grid).toEqual({ width: 10, height: 10 });
    expect(r.layers).toHaveLength(400);
    expect(r.bodies.map((b) => b.name)).toContain('white');
    expect(r.bodies.length).toBeGreaterThan(1);
    for (const body of r.bodies) {
      expect(body.validation?.isWatertight).toBe(true);
      expect(body.validation?.signedVolume).toBeGreaterThan(0);
    }
    const t = engine.chromaTransmission(p, new Uint8Array([0, 0, 0, 0, 1, 0, 0, 0]));
    expect(t).toHaveLength(6);
    expect(t[3]).toBeLessThan(t[0]!);
    for (const vendor of ['generic', 'bambu', 'prusa'] as const) {
      const entries = engine.unpackArchive(engine.writeChroma3mf(r.bodies, 'Colour plate', vendor));
      expect(entries.map((e) => e.name)).toContain('3D/3dmodel.model');
      const xml = new TextDecoder().decode(
        entries.find((e) => e.name === '3D/3dmodel.model')?.data,
      );
      expect(xml).toContain('basematerials');
      expect(xml).toContain('Colour plate');
    }
    const stls = engine.unpackArchive(engine.writeStlZip(r.bodies, 'Keep the origins aligned.'));
    expect(stls).toHaveLength(r.bodies.length + 1);
    expect(stls.map((e) => e.name)).toContain('white.stl');
  });

  it('builds a watertight lithophane from the demo image', () => {
    const engine = createEngineCore(ll);
    const img = engine.demoImage(300, 200, 64);
    expect(img.preview.width).toBe(64);
    expect(img.preview.height).toBe(43);
    const r = engine.buildLithophane(img.full, small, { validate: true });
    expect(r.grid).toEqual({ width: 121, height: 81, pitch: 0.25 });
    expect(r.mesh.indices.length).toBe(r.triangleCount * 3);
    expect(r.mesh.thickness.length).toBe(r.mesh.positions.length / 3);
    expect(r.validation?.isWatertight).toBe(true);
    expect(r.validation?.genus).toBe(0);
    // 3 mm border at 0.25 mm pitch leaves 121 - 2*12 columns of picture.
    expect(r.processed.width).toBe(97);
    expect(r.processed.data.length).toBe(r.processed.width * r.processed.height);
  });

  it('adds one genus per hanging hole and works for curved shapes', () => {
    const engine = createEngineCore(ll);
    const img = engine.demoImage(120, 80, 32);
    const r = engine.buildLithophane(
      img.full,
      {
        ...small,
        shape: { kind: 'curved', arcDeg: 120 },
        holes: { ...small.holes, count: 2, diameterMm: 3 },
        base: { heightMm: 4, frontMm: 2, backMm: 2 },
      },
      { validate: true },
    );
    expect(r.validation?.isWatertight).toBe(true);
    expect(r.validation?.genus).toBe(2);
  });

  it('rejects invalid parameters before calling the engine', () => {
    const engine = createEngineCore(ll);
    const img = engine.demoImage(16, 16, 8);
    const mapping = { ...small.mapping, tMin: 3, tMax: 1 };
    expect(() => engine.buildLithophane(img.full, { ...small, mapping })).toThrow();
  });

  it('traces the transparency outline from RGBA and carries alpha through downscaling', () => {
    const engine = createEngineCore(ll);
    const n = 160;
    const rgba = new Uint8Array(n * n * 4);
    for (let k = 0; k < n * n; k++) {
      const d = Math.hypot((k % n) - 80, Math.floor(k / n) - 80);
      rgba.set([90, 90, 90, d < 50 ? 255 : 0], k * 4);
    }
    const full = engine.imageFromRgba(rgba, n, n);
    expect(full.alpha?.length).toBe(n * n);
    const prepared = engine.prepare(full, n, n, 40);
    expect(prepared.preview.alpha?.length).toBe(prepared.preview.data.length);
    const params: LithophaneParams = {
      ...small,
      widthMm: 30,
      heightMm: 30,
      outline: { kind: 'alpha', threshold: 0.5, smoothingMm: 0.4 },
    };
    const r = engine.buildLithophane(prepared.full, params, { validate: true });
    expect(r.validation?.isWatertight).toBe(true);
    expect(r.validation?.genus).toBe(0);
    // Opaque disc spans 62.5% of the 24 mm picture plus a 3 mm border on each side.
    const xs = r.mesh.positions.filter((_, i) => i % 3 === 0);
    const span = Math.max(...xs) - Math.min(...xs);
    expect(span).toBeGreaterThan(19.5);
    expect(span).toBeLessThan(23.5);
    const opaque = engine.imageFromRgba(new Uint8Array([1, 2, 3, 255]), 1, 1);
    expect(opaque.alpha).toBeUndefined();
    expect(() => engine.buildLithophane({ ...prepared.full, alpha: undefined }, params)).toThrow(
      /transparency/,
    );
  });

  it('builds a night light with its clip tab', () => {
    const engine = createEngineCore(ll);
    const img = engine.demoImage(300, 200, 32);
    const r = engine.buildLithophane(
      img.full,
      {
        ...small,
        shape: { kind: 'nightLight', arcDeg: 40, tabWidthMm: 10, tabHeightMm: 6 },
        outline: { kind: 'heart' },
      },
      { validate: true },
    );
    expect(r.validation?.isWatertight).toBe(true);
    expect(r.validation?.shells).toBe(1);
  });

  it('round-trips archives through the engine and rejects garbage', () => {
    const engine = createEngineCore(ll);
    const entries = [
      { name: 'project.json', data: new TextEncoder().encode('{"a":1}') },
      { name: 'image/photo.png', data: new Uint8Array(10_000).map((_, i) => i % 7) },
    ];
    const zip = engine.packArchive(entries);
    expect(Array.from(zip.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(engine.unpackArchive(zip)).toEqual(entries);
    expect(() => engine.unpackArchive(new Uint8Array([1, 2, 3]))).toThrow(/archive/);
  });
  it('converts RGBA to luminance and writes STL', () => {
    const engine = createEngineCore(ll);
    const img = engine.imageFromRgba(new Uint8Array([0, 0, 0, 255, 255, 255, 255, 255]), 2, 1);
    expect(Array.from(img.data)).toEqual([0, 65535]);
    const stl = engine.writeStl(
      new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      new Uint32Array([0, 1, 2]),
      'test',
    );
    expect(stl.length).toBe(84 + 50);
  });

  it('writes a 3MF package for a lithophane', () => {
    const engine = createEngineCore(ll);
    const img = engine.demoImage(120, 80, 32);
    const r = engine.buildLithophane(img.full, small);
    const bytes = engine.write3mf(r.mesh.positions, r.mesh.indices, 'test');
    expect(Array.from(bytes.subarray(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);
    expect(() =>
      engine.write3mf(new Float32Array([0, 0, 0]), new Uint32Array([0, 0, 1]), 'bad'),
    ).toThrow();
  });

  it('writes multi-part 3MF and STL ZIP exports', () => {
    const engine = createEngineCore(ll);
    const tri = {
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint32Array([0, 1, 2]),
    };
    const parts = [
      { name: 'front panel', ...tri },
      { name: 'housing', ...tri },
      { name: 'housing', ...tri },
    ];
    const model = engine
      .unpackArchive(engine.write3mfParts(parts, 'box'))
      .find((e) => e.name.endsWith('.model'));
    const xml = new TextDecoder().decode(model?.data);
    expect(xml.match(/<object /g)?.length).toBe(3);
    expect(xml.match(/<item /g)?.length).toBe(3);
    expect(xml).toContain('name="front panel"');
    const zip = engine.unpackArchive(engine.writeStlZip(parts, '# notes'));
    expect(zip.map((e) => e.name)).toEqual([
      'front-panel.stl',
      'housing.stl',
      'housing-2.stl',
      'print-notes.md',
    ]);
    expect(zip[0]?.data.length).toBe(84 + 50);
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
