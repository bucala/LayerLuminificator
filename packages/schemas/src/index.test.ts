import { describe, expect, it } from 'vitest';
import {
  BUILTIN_PROFILES,
  DEFAULT_CHROMA,
  DEFAULT_LITHOPHANE,
  LithophaneParamsSchema,
  PROJECT_FORMAT,
  estimateTriangles,
  gridSize,
  migrateProject,
} from './index';

describe('LithophaneParamsSchema', () => {
  it('accepts the defaults', () => {
    expect(LithophaneParamsSchema.parse(DEFAULT_LITHOPHANE)).toEqual(DEFAULT_LITHOPHANE);
  });

  it('rejects an inverted thickness range', () => {
    const mapping = { ...DEFAULT_LITHOPHANE.mapping, tMin: 3, tMax: 1 };
    expect(LithophaneParamsSchema.safeParse({ ...DEFAULT_LITHOPHANE, mapping }).success).toBe(
      false,
    );
  });

  it('rejects a pitch below the supported minimum and a crop outside the picture', () => {
    expect(LithophaneParamsSchema.safeParse({ ...DEFAULT_LITHOPHANE, pitch: 0.01 }).success).toBe(
      false,
    );
    const image = { ...DEFAULT_LITHOPHANE.image, crop: { x: 0.5, y: 0, w: 0.8, h: 1 } };
    expect(LithophaneParamsSchema.safeParse({ ...DEFAULT_LITHOPHANE, image }).success).toBe(false);
  });

  it('validates curved arcs', () => {
    const ok = { ...DEFAULT_LITHOPHANE, shape: { kind: 'curved', arcDeg: 120 } };
    const bad = { ...DEFAULT_LITHOPHANE, shape: { kind: 'curved', arcDeg: 270 } };
    expect(LithophaneParamsSchema.safeParse(ok).success).toBe(true);
    expect(LithophaneParamsSchema.safeParse(bad).success).toBe(false);
  });
});

describe('grid helpers', () => {
  it('match the Rust grid size', () => {
    expect(gridSize(150, 0.15)).toBe(1001);
    expect(estimateTriangles({ widthMm: 150, heightMm: 100, pitch: 0.15 })).toBe(
      2 * 1000 * 667 + 4 * (1001 + 668),
    );
  });
});

describe('migrateProject', () => {
  const doc = {
    format: PROJECT_FORMAT,
    version: 1,
    savedAt: '2026-01-01T00:00:00.000Z',
    params: DEFAULT_LITHOPHANE,
    autoHeight: true,
    printer: { nozzleMm: 0.4, layerHeightMm: 0.12 },
    profile: BUILTIN_PROFILES[0],
    light: { cct: 2700, intensity: 1.4 },
    image: { name: 'cat.jpg', path: 'image/cat.jpg' },
  };

  it('accepts a current project unchanged', () => {
    const current = {
      ...doc,
      mode: 'chroma',
      chroma: {
        ...DEFAULT_CHROMA,
        filaments: {
          ...DEFAULT_CHROMA.filaments,
          c: { ...DEFAULT_CHROMA.filaments.c, alphaMm: [2, 0.1, 0.3] },
        },
      },
    };
    expect(migrateProject(JSON.parse(JSON.stringify(current)))).toEqual(current);
  });

  it('fills settings missing from older files with defaults', () => {
    const { outline: _outline, ...older } = DEFAULT_LITHOPHANE;
    const { curve: _curve, ...olderImage } = DEFAULT_LITHOPHANE.image;
    const migrated = migrateProject({ ...doc, params: { ...older, image: olderImage } });
    expect(migrated.mode).toBe('mono');
    expect(migrated.chroma).toEqual(DEFAULT_CHROMA);
    const p = migrated.params;
    expect(p.outline).toEqual({ kind: 'rect' });
    expect(p.image.curve).toEqual([]);
  });

  it('rejects foreign, newer and damaged files with a readable message', () => {
    expect(() => migrateProject({ hello: 1 })).toThrow(/not a LayerLuminificator project/);
    expect(() => migrateProject({ ...doc, version: 2 })).toThrow(/newer version/);
    expect(() => migrateProject({ ...doc, params: { ...doc.params, pitch: -1 } })).toThrow(
      /damaged \(params\.pitch/,
    );
  });
});
