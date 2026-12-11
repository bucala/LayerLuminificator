import { describe, expect, it } from 'vitest';
import { DEFAULT_LITHOPHANE, LithophaneParamsSchema, estimateTriangles, gridSize } from './index';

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
