import { CHROMA_CHANNELS, type ChromaChannel, type ChromaParams } from '@ll/schemas';

/** Layers per step: 0, 1, 2, 4, 6, 8, 12, 16. */
export const WEDGE_STEPS = [0, 1, 2, 4, 6, 8, 12, 16] as const;
/** Patch size and gap in mm. */
export const WEDGE_PATCH_MM = 8;
export const WEDGE_GAP_MM = 2;

export interface WedgeLayout {
  gridWidth: number;
  gridHeight: number;
  patchPx: number;
  gapPx: number;
}

export function wedgeLayout(pixelMm: number): WedgeLayout {
  const patchPx = Math.max(4, Math.round(WEDGE_PATCH_MM / pixelMm));
  const gapPx = Math.max(1, Math.round(WEDGE_GAP_MM / pixelMm));
  return {
    patchPx,
    gapPx,
    gridWidth: WEDGE_STEPS.length * patchPx + (WEDGE_STEPS.length + 1) * gapPx,
    gridHeight: CHROMA_CHANNELS.length * patchPx + (CHROMA_CHANNELS.length + 1) * gapPx,
  };
}

/** Planar C,M,Y,K layer counts for the step wedge, row 0 = top (cyan row first). */
export function wedgeLayers(layout: WedgeLayout): Uint8Array {
  const { gridWidth: gw, gridHeight: gh, patchPx, gapPx } = layout;
  const layers = new Uint8Array(4 * gw * gh);
  CHROMA_CHANNELS.forEach((c, row) => {
    const y0 = gapPx + row * (patchPx + gapPx);
    const plane = layers.subarray(row * gw * gh, (row + 1) * gw * gh);
    WEDGE_STEPS.forEach((layers_, i) => {
      const x0 = gapPx + i * (patchPx + gapPx);
      for (let y = y0; y < y0 + patchPx; y++)
        plane.fill(layers_, y * gw + x0, y * gw + x0 + patchPx);
    });
  });
  return layers;
}

/** Parameters for building the wedge: no frame, no cleanup, full white backing. */
export function wedgeParams(p: ChromaParams): ChromaParams {
  return { ...p, borderMm: 0, minFeatureMm: 0, dither: false };
}

/** Centre of each patch in grid pixels: [row][step] = [x, y], row 0 = top (C). */
export function wedgePatchCenters(layout: WedgeLayout): [number, number][][] {
  const { patchPx, gapPx } = layout;
  return CHROMA_CHANNELS.map((_, row) =>
    WEDGE_STEPS.map((_, i) => [
      gapPx + i * (patchPx + gapPx) + patchPx / 2,
      gapPx + row * (patchPx + gapPx) + patchPx / 2,
    ]),
  );
}

const srgbToLinear = (v: number) => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
};

/**
 * Fits absorption (mm⁻¹) per channel from photographed patch intensities.
 * `samples[row][step]` is linear RGB of the patch centre; step 0 (no colour
 * layers) is the per-row reference. Regression through the origin of
 * −ln(I/I₀) against thickness.
 */
export function fitAbsorption(
  samples: [number, number, number][][],
  layerHeightMm: number,
): { alpha: [number, number, number]; rms: number }[] {
  return CHROMA_CHANNELS.map((_, row) => {
    const ref = samples[row]![0]!;
    const alpha: [number, number, number] = [0, 0, 0];
    const residual: number[][] = [[], [], []];
    for (let ch = 0; ch < 3; ch++) {
      const i0 = Math.max(ref[ch]!, 1e-6);
      let num = 0;
      let den = 0;
      const points: Array<[number, number]> = [];
      for (let i = 1; i < WEDGE_STEPS.length; i++) {
        const t = WEDGE_STEPS[i]! * layerHeightMm;
        const v = -Math.log(Math.max(samples[row]![i]![ch]!, 1e-6) / i0);
        if (v > -0.05) points.push([t, Math.max(v, 0)]);
        num += t * Math.max(v, 0);
        den += t * t;
      }
      alpha[ch] = den > 0 ? num / den : 0;
      residual[ch] = points.map(([t, v]) => v - alpha[ch]! * t);
    }
    const all = residual.flat();
    const rms = Math.sqrt(all.reduce((s, e) => s + e * e, 0) / Math.max(all.length, 1));
    return { alpha, rms };
  });
}

/**
 * Reads the patch intensities out of a photographed wedge. `rect` is the
 * wedge's bounding box in photo pixels (any aspect; it is stretched onto the
 * layout). Returns linear-RGB samples per row and step.
 */
export function sampleWedgePhoto(
  rgba: Uint8ClampedArray,
  photoWidth: number,
  photoHeight: number,
  rect: { x0: number; y0: number; x1: number; y1: number },
  layout: WedgeLayout,
): [number, number, number][][] {
  const centres = wedgePatchCenters(layout);
  const sx = (rect.x1 - rect.x0) / layout.gridWidth;
  const sy = (rect.y1 - rect.y0) / layout.gridHeight;
  const rx = (sx * layout.patchPx) / 4;
  const ry = (sy * layout.patchPx) / 4;
  return centres.map((row) =>
    row.map(([gx, gy]) => {
      const cx = rect.x0 + gx * sx;
      const cy = rect.y0 + gy * sy;
      const acc = [0, 0, 0];
      let n = 0;
      for (
        let y = Math.max(0, Math.round(cy - ry));
        y <= Math.min(photoHeight - 1, Math.round(cy + ry));
        y++
      )
        for (
          let x = Math.max(0, Math.round(cx - rx));
          x <= Math.min(photoWidth - 1, Math.round(cx + rx));
          x++
        ) {
          const o = (y * photoWidth + x) * 4;
          acc[0] = acc[0]! + srgbToLinear(rgba[o]!);
          acc[1] = acc[1]! + srgbToLinear(rgba[o + 1]!);
          acc[2] = acc[2]! + srgbToLinear(rgba[o + 2]!);
          n++;
        }
      return [acc[0]! / n, acc[1]! / n, acc[2]! / n] as [number, number, number];
    }),
  );
}

/** Grid-line rectangles (photo pixels) for the overlay after the drag. */
export function wedgeOverlay(
  rect: { x0: number; y0: number; x1: number; y1: number },
  layout: WedgeLayout,
): { rows: number; cols: number; patches: Array<[number, number, number, number]> } {
  const sx = (rect.x1 - rect.x0) / layout.gridWidth;
  const sy = (rect.y1 - rect.y0) / layout.gridHeight;
  const patches: Array<[number, number, number, number]> = [];
  for (let r = 0; r < 4; r++)
    for (let i = 0; i < WEDGE_STEPS.length; i++) {
      const x = rect.x0 + (layout.gapPx + i * (layout.patchPx + layout.gapPx)) * sx;
      const y = rect.y0 + (layout.gapPx + r * (layout.patchPx + layout.gapPx)) * sy;
      patches.push([x, y, layout.patchPx * sx, layout.patchPx * sy]);
    }
  return { rows: 4, cols: WEDGE_STEPS.length, patches };
}
