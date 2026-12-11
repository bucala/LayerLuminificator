import type { CropRect, ImageAdjust, LithophaneParams } from '@ll/schemas';

export interface Size {
  width: number;
  height: number;
}

export interface Bounds {
  min: [number, number, number];
  max: [number, number, number];
}

/** Canvas size after quarter turns (matches `ImageAdjust::canvas_size`). */
export function canvasSize(img: Size, rotateQuarter: number): Size {
  return rotateQuarter % 2 === 1
    ? { width: img.height, height: img.width }
    : { width: img.width, height: img.height };
}

/** Width / height of the cropped picture in source pixels. */
export function cropAspect(img: Size, adjust: ImageAdjust): number {
  const c = canvasSize(img, adjust.rotateQuarter);
  return (adjust.crop.w * c.width) / (adjust.crop.h * c.height);
}

/** Size of the picture area: the sheet minus frame and base. */
export function pictureArea(p: LithophaneParams): Size {
  const b = p.border.widthMm;
  const base = p.base.heightMm > 0 ? p.base.heightMm : 0;
  return { width: p.widthMm - 2 * b, height: p.heightMm - b - Math.max(b, base) };
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Largest crop with the given pixel aspect, centred where the current crop is. */
export function fitCropToAspect(crop: CropRect, aspect: number, canvas: Size): CropRect {
  const ratio = canvas.width / canvas.height;
  let w = crop.w;
  let h = (w * ratio) / aspect;
  if (h > 1) {
    h = 1;
    w = aspect / ratio;
  }
  if (w > 1) {
    w = 1;
    h = ratio / aspect;
  }
  const cx = crop.x + crop.w / 2;
  const cy = crop.y + crop.h / 2;
  return {
    x: clamp(cx - w / 2, 0, 1 - w),
    y: clamp(cy - h / 2, 0, 1 - h),
    w,
    h,
  };
}

function sameCrop(a: CropRect, b: CropRect): boolean {
  return (
    Math.abs(a.x - b.x) < 1e-6 &&
    Math.abs(a.y - b.y) < 1e-6 &&
    Math.abs(a.w - b.w) < 1e-6 &&
    Math.abs(a.h - b.h) < 1e-6
  );
}

/**
 * Keeps the picture undistorted: with `autoHeight` the sheet height follows the
 * crop; otherwise the crop is fitted to the picture area's aspect.
 */
export function normalizeParams(
  p: LithophaneParams,
  img: Size | null,
  autoHeight: boolean,
): LithophaneParams {
  if (!img) return p;
  const area = pictureArea(p);
  if (area.width <= 0) return p;
  if (autoHeight) {
    const b = p.border.widthMm;
    const base = p.base.heightMm > 0 ? p.base.heightMm : 0;
    const height = clamp(
      round1(area.width / cropAspect(img, p.image) + b + Math.max(b, base)),
      5,
      500,
    );
    return height === p.heightMm ? p : { ...p, heightMm: height };
  }
  if (area.height <= 0) return p;
  const crop = fitCropToAspect(
    p.image.crop,
    area.width / area.height,
    canvasSize(img, p.image.rotateQuarter),
  );
  return sameCrop(crop, p.image.crop) ? p : { ...p, image: { ...p.image, crop } };
}

/** Long side of the live preview grid, in nodes. */
export const PREVIEW_NODES = 300;

/** Same parameters at a coarse pitch for the live preview tier. */
export function previewParams(p: LithophaneParams): LithophaneParams {
  const coarse = Math.max(p.widthMm, p.heightMm) / PREVIEW_NODES;
  if (coarse <= p.pitch) return p;
  return { ...p, pitch: Math.ceil(coarse * 1000) / 1000 };
}

export function meshBounds(positions: Float32Array): Bounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  return { min, max };
}
