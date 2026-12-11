import { describe, expect, it } from 'vitest';
import { DEFAULT_LITHOPHANE, DEFAULT_SPHERE, DEFAULT_SPIDER } from '@ll/schemas';
import { cropAspect, fitCropToAspect, normalizeParams, previewParams } from './derive';

const img = { width: 3000, height: 2000 };

describe('normalizeParams', () => {
  it('derives the height from the crop when autoHeight is on', () => {
    const p = { ...DEFAULT_LITHOPHANE, widthMm: 126, border: { widthMm: 3, thicknessMm: null } };
    const n = normalizeParams(p, img, true);
    // Picture 120 mm wide at 3:2 → 80 mm, plus 3 mm frame top and bottom.
    expect(n.heightMm).toBe(86);
  });

  it('accounts for a base taller than the frame', () => {
    const p = {
      ...DEFAULT_LITHOPHANE,
      widthMm: 126,
      border: { widthMm: 3, thicknessMm: null },
      base: { heightMm: 6, frontMm: 3, backMm: 3 },
    };
    expect(normalizeParams(p, img, true).heightMm).toBe(89);
  });

  it('fits the crop to the sheet when autoHeight is off', () => {
    const p = {
      ...DEFAULT_LITHOPHANE,
      widthMm: 100,
      heightMm: 100,
      border: { widthMm: 0, thicknessMm: null },
    };
    const n = normalizeParams(p, img, false);
    expect(cropAspect(img, n.image)).toBeCloseTo(1, 6);
    expect(n.image.crop.h).toBeCloseTo(1, 6);
    expect(n.image.crop.x).toBeCloseTo((1 - n.image.crop.w) / 2, 6);
  });

  it('returns the same object when nothing changes', () => {
    const p = normalizeParams({ ...DEFAULT_LITHOPHANE }, img, true);
    expect(normalizeParams(p, img, true)).toBe(p);
  });
});

describe('lampshade', () => {
  const shade = {
    ...DEFAULT_LITHOPHANE,
    shape: {
      kind: 'lampshade' as const,
      topDiameterMm: 80,
      bottomDiameterMm: 100,
      reliefInside: true,
      spider: DEFAULT_SPIDER,
    },
    border: { widthMm: 4, thicknessMm: null },
  };

  it('wraps the mean circumference and sizes the height from the picture', () => {
    const n = normalizeParams(shade, img, true);
    expect(n.widthMm).toBe(282.7);
    // 282.7 / 1.5 = 188.47 plus two 4 mm rings.
    expect(n.heightMm).toBe(196.5);
  });

  it('crops the picture to the band when the height is fixed', () => {
    const n = normalizeParams({ ...shade, heightMm: 108 }, img, false);
    expect(cropAspect(img, n.image)).toBeCloseTo(282.7 / 100, 4);
  });
});

describe('sphere', () => {
  const sphere = {
    ...DEFAULT_LITHOPHANE,
    shape: DEFAULT_SPHERE,
    border: { widthMm: 3, thicknessMm: null },
  };

  it('derives the picture size from diameter and opening and crops to it', () => {
    const n = normalizeParams(sphere, img, true);
    // π·120 around; 60·(π − π/4) of arc minus the 3 mm cap and rim bands.
    expect(n.widthMm).toBe(377);
    expect(n.heightMm).toBe(135.4);
    expect(cropAspect(img, n.image)).toBeCloseTo(377 / 135.4, 4);
  });
});
describe('helpers', () => {
  it('fitCropToAspect stays inside the picture', () => {
    const c = fitCropToAspect({ x: 0.8, y: 0.8, w: 0.2, h: 0.2 }, 0.5, { width: 100, height: 100 });
    expect(c.x + c.w).toBeLessThanOrEqual(1);
    expect(c.y + c.h).toBeLessThanOrEqual(1);
    expect(c.w / c.h).toBeCloseTo(0.5, 6);
  });

  it('previewParams coarsens fine pitches only', () => {
    expect(previewParams({ ...DEFAULT_LITHOPHANE, widthMm: 150, pitch: 0.15 }).pitch).toBe(0.5);
    const coarse = { ...DEFAULT_LITHOPHANE, widthMm: 30, heightMm: 20, pitch: 0.2 };
    expect(previewParams(coarse)).toBe(coarse);
  });
});
