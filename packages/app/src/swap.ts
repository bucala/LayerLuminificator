/**
 * Single-extruder "swap mode" (HueForge-style): one grey relief whose colour
 * bands are global z-ranges, so a manual filament change at a layer height
 * swaps the colour everywhere at once. True per-pixel colour needs the
 * multi-material export; this mode approximates it.
 */
export interface SwapPlan {
  /** Colour-band boundaries from the bed, length 5 (0 … maxTop). */
  boundaries: [number, number, number, number, number];
  /** Per-pixel total colour thickness (mm), row 0 = top of the picture. */
  tops: Float32Array;
}

type Vec3 = [number, number, number];

/**
 * Solves band heights and per-pixel total thickness.
 * @param target linear RGB transmission the stack should reach (white included)
 * @param whiteT transmission of the white backing alone, per channel
 * @param alpha absorption per band (print order: bed first), per channel
 * @param bandMax maximum height of each band (same order)
 */
export function solveSwap(
  target: Float32Array,
  n: number,
  whiteT: Vec3,
  alpha: Vec3[],
  bandMax: [number, number, number, number],
): SwapPlan {
  const d = new Float64Array(3 * n);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < 3; c++) {
      const t = Math.max(target[i * 3 + c]!, 1e-9);
      d[i * 3 + c] = Math.max(0, -Math.log(t / whiteT[c]!));
    }

  // Initial boundaries from the per-band target means.
  const means = [0, 0, 0, 0];
  for (let f = 0; f < 4; f++) {
    const a = (alpha[f]![0]! + alpha[f]![1]! + alpha[f]![2]!) / 3;
    means[f] = a > 1e-9 ? bandMax[f]! * 0.5 : 0;
  }
  let bounds: [number, number, number, number, number] = [
    0,
    means[0]!,
    means[0]! + means[1]!,
    means[0]! + means[1]! + means[2]!,
    means[0]! + means[1]! + means[2]! + means[3]!,
  ];
  for (let f = 0; f < 4; f++) bounds[f + 1] = Math.min(bounds[f + 1]!, cumMax(bandMax, f));

  let tops = solveTops(d, n, alpha, bounds);
  // Coordinate descent on the inner boundaries.
  const sample = sampleIndices(n, 4000);
  for (let sweep = 0; sweep < 3; sweep++) {
    let improved = false;
    for (let f = 1; f < 4; f++) {
      const lo = bounds[f - 1]! + 0.04;
      const hi = cumMax(bandMax, f) - (bounds[f]! - bounds[f - 1]!) * 0 + 0;
      const limit = Math.min(cumMax(bandMax, f), bounds[f + 1]! - 0.0);
      void hi;
      let best = bounds[f]!;
      let bestErr = swapError(d, sample, alpha, bounds);
      for (let h = lo; h <= limit + 1e-9; h += Math.max(0.04, (limit - lo) / 16)) {
        bounds[f] = Math.min(h, cumMax(bandMax, f));
        const e = swapError(d, sample, alpha, bounds);
        if (e < bestErr - 1e-9) {
          bestErr = e;
          best = bounds[f]!;
        }
      }
      bounds[f] = best;
      if (Math.abs(best - bounds[f]!) > 1e-9) improved = true;
    }
    tops = solveTops(d, n, alpha, bounds);
    if (!improved) break;
  }
  return { boundaries: bounds, tops };
}

const cumMax = (bandMax: readonly number[], f: number) =>
  bandMax[0]! + (f >= 1 ? bandMax[1]! : 0) + (f >= 2 ? bandMax[2]! : 0) + (f >= 3 ? bandMax[3]! : 0);

function sampleIndices(n: number, max: number): Uint32Array {
  const step = Math.max(1, Math.floor(n / max));
  const out: number[] = [];
  for (let i = 0; i < n; i += step) out.push(i);
  return Uint32Array.from(out);
}

/** Error of the current boundaries over the sampled pixels (log space). */
function swapError(
  d: Float64Array,
  sample: Uint32Array,
  alpha: Vec3[],
  bounds: readonly number[],
): number {
  let err = 0;
  for (const i of sample) {
    const t = solveTop(d, i, alpha, bounds);
    for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let f = 0; f < 4; f++)
        sum += alpha[f]![c]! * clampBand(t, bounds[f]!, bounds[f + 1]!);
      const r = sum - d[i * 3 + c]!;
      err += r * r;
    }
  }
  return err;
}

const clampBand = (t: number, lo: number, hi: number) =>
  Math.min(Math.max(t - lo, 0), Math.max(hi - lo, 0));

function solveTops(
  d: Float64Array,
  n: number,
  alpha: Vec3[],
  bounds: readonly number[],
): Float32Array {
  const tops = new Float32Array(n);
  for (let i = 0; i < n; i++) tops[i] = solveTop(d, i, alpha, bounds);
  return tops;
}

/**
 * Best total thickness for one pixel. The squared log error is convex in T
 * (piecewise quadratic), so bisection on its derivative finds the optimum.
 */
function solveTop(d: Float64Array, i: number, alpha: Vec3[], bounds: readonly number[]): number {
  const d0 = d[i * 3]!;
  const d1 = d[i * 3 + 1]!;
  const d2 = d[i * 3 + 2]!;
  const deriv = (t: number) => {
    let acc = 0;
    for (let c = 0; c < 3; c++) {
      const dc = c === 0 ? d0 : c === 1 ? d1 : d2;
      let sum = 0;
      let slope = 0;
      for (let f = 0; f < 4; f++) {
        const lo = bounds[f]!;
        const hi = bounds[f + 1]!;
        sum += alpha[f]![c]! * clampBand(t, lo, hi);
        if (t > lo && t < hi) slope += alpha[f]![c]!;
      }
      acc += (sum - dc) * slope;
    }
    return acc;
  };
  let lo = 0;
  let hi = bounds[4]!;
  if (deriv(lo) >= 0) return 0;
  if (deriv(hi) <= 0) return hi;
  for (let it = 0; it < 40; it++) {
    const mid = (lo + hi) / 2;
    if (deriv(mid) > 0) hi = mid;
    else lo = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Closed heightfield: flat white-backed bottom (z = 0) and the relief top at
 * `whiteMm + tops`. Row 0 of `tops` is the top of the picture (+Y).
 */
export function heightfieldMesh(
  tops: Float32Array,
  gw: number,
  gh: number,
  pixelMm: number,
  whiteMm: number,
): { positions: Float32Array; indices: Uint32Array } {
  const n = gw * gh;
  const positions = new Float32Array(2 * n * 3);
  const x0 = (-(gw - 1) * pixelMm) / 2;
  const y0 = (-(gh - 1) * pixelMm) / 2;
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      positions[k * 3] = x0 + i * pixelMm;
      positions[k * 3 + 1] = y0 + (gh - 1 - j) * pixelMm;
      positions[k * 3 + 2] = 0;
      positions[(n + k) * 3] = positions[k * 3]!;
      positions[(n + k) * 3 + 1] = positions[k * 3 + 1]!;
      positions[(n + k) * 3 + 2] = whiteMm + tops[k]!;
    }
  const quads = (gw - 1) * (gh - 1) * 2 + 2 * (gw - 1 + gh - 1);
  const indices = new Uint32Array(quads * 3);
  let q = 0;
  const tri = (a: number, b: number, c: number) => {
    indices[q++] = a;
    indices[q++] = b;
    indices[q++] = c;
  };
  for (let j = 0; j < gh - 1; j++)
    for (let i = 0; i < gw - 1; i++) {
      const a = j * gw + i;
      const b = a + 1;
      const c = a + gw;
      const d = c + 1;
      // Bottom faces down (-Z), top faces up (+Z).
      tri(a, c, b);
      tri(b, c, d);
      tri(n + a, n + b, n + c);
      tri(n + b, n + d, n + c);
    }
  for (let i = 0; i < gw - 1; i++) {
    // Top edge (row 0, +Y) and bottom edge (last row, -Y).
    tri(i, i + 1, n + i);
    tri(i + 1, n + i + 1, n + i);
    const a = (gh - 1) * gw + i;
    tri(a, n + a, a + 1);
    tri(a + 1, n + a, n + a + 1);
  }
  for (let j = 0; j < gh - 1; j++) {
    const a = j * gw;
    tri(a, n + a, a + gw);
    tri(a + gw, n + a, n + a + gw);
    const b = j * gw + gw - 1;
    tri(b, b + gw, n + b);
    tri(b + gw, n + b + gw, n + b);
  }
  return { positions, indices };
}

/** Markdown schedule for manual filament swaps. */
export function swapSchedule(
  order: string[],
  names: string[],
  whiteName: string,
  whiteMm: number,
  bounds: readonly number[],
  layerHeightMm: number,
): string {
  const layer = (z: number) => Math.round(z / layerHeightMm);
  const lines = [
    '# Filament swap schedule (single extruder)',
    '',
    `Print face-down on the bed. Layer height: ${layerHeightMm} mm. Colours blend only`,
    'across layers, not within one: this is an approximation of the multi-material print.',
    '',
    `1. Start with **${whiteName}** (backing) for layers 0–${layer(whiteMm)}.`,
  ];
  for (let f = 0; f < 4; f++) {
    const z = whiteMm + bounds[f]!;
    lines.push(
      `${f + 2}. At layer ${layer(z)} (z = ${z.toFixed(2)} mm) swap to **${names[f]!}** (${order[f]!.toUpperCase()}).`,
    );
  }
  lines.push('', `The last colour reaches the relief surface (z up to ${(whiteMm + bounds[4]!).toFixed(2)} mm).`);
  return lines.join('\n');
}
