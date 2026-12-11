import { ChromaParamsSchema, type ChromaParams } from '@ll/schemas';
import { canvasSize, cropAspect, fitCropToAspect, type Size } from './derive';

const round1 = (v: number) => Math.round(v * 10) / 10;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Longest grid side of the live chromaphane preview, in pixels. */
export const CHROMA_PREVIEW_PIXELS = 200;

/**
 * Keeps the picture undistorted: with `autoHeight` the height follows the
 * crop; otherwise the crop is fitted to the picture's aspect.
 */
export function normalizeChromaParams(
  p: ChromaParams,
  img: Size | null,
  autoHeight: boolean,
): ChromaParams {
  if (!img) return p;
  if (autoHeight) {
    const heightMm = clamp(round1(p.widthMm / cropAspect(img, p.image)), 10, 400);
    return heightMm === p.heightMm ? p : { ...p, heightMm };
  }
  const crop = fitCropToAspect(
    p.image.crop,
    p.widthMm / p.heightMm,
    canvasSize(img, p.image.rotateQuarter),
  );
  const same =
    Math.abs(crop.x - p.image.crop.x) < 1e-6 &&
    Math.abs(crop.y - p.image.crop.y) < 1e-6 &&
    Math.abs(crop.w - p.image.crop.w) < 1e-6 &&
    Math.abs(crop.h - p.image.crop.h) < 1e-6;
  return same ? p : { ...p, image: { ...p.image, crop } };
}

/** Same parameters with a coarser pixel pitch for the live preview tier. */
export function previewChromaParams(p: ChromaParams): ChromaParams {
  const long = Math.max(p.widthMm, p.heightMm);
  const pixelMm = Math.max(p.pixelMm, long / CHROMA_PREVIEW_PIXELS);
  if (pixelMm <= p.pixelMm * 1.001) return p;
  return { ...p, pixelMm: Math.ceil(pixelMm * 1000) / 1000 };
}

export function invalidChromaReason(p: ChromaParams): string | null {
  const r = ChromaParamsSchema.safeParse(p);
  return r.success
    ? null
    : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
}
