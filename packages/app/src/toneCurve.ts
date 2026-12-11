/** Control points `[x, y]`, perceptual, both in `[0, 1]`. */
export type CurvePoint = [number, number];

export const IDENTITY_CURVE: CurvePoint[] = [
  [0, 0],
  [1, 1],
];

/**
 * Samples the monotone cubic (Fritsch-Carlson) curve through `points` at
 * `n + 1` evenly spaced inputs. Mirrors `ll_image::curve_lut` so the editor
 * draws exactly what the engine applies.
 */
export function sampleCurve(points: readonly CurvePoint[], n: number): number[] {
  const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
  const pts = points
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .map(([x, y]) => [clamp01(x), clamp01(y)] as CurvePoint)
    .sort((a, b) => a[0] - b[0])
    .filter((p, k, arr) => k === 0 || Math.abs(p[0] - arr[k - 1]![0]) >= 1e-6);
  const at = (k: number) => k / n;
  if (pts.length === 0) return Array.from({ length: n + 1 }, (_, k) => at(k));
  if (pts.length === 1) return Array.from({ length: n + 1 }, () => pts[0]![1]);
  const m = pts.length;
  const x = (k: number) => pts[k]![0];
  const y = (k: number) => pts[k]![1];
  const delta = Array.from({ length: m - 1 }, (_, k) => (y(k + 1) - y(k)) / (x(k + 1) - x(k)));
  const tan = new Array<number>(m).fill(0);
  tan[0] = delta[0]!;
  tan[m - 1] = delta[m - 2]!;
  for (let k = 1; k < m - 1; k++) {
    tan[k] = delta[k - 1]! * delta[k]! <= 0 ? 0 : (delta[k - 1]! + delta[k]!) / 2;
  }
  for (let k = 0; k < m - 1; k++) {
    const d = delta[k]!;
    if (d === 0) {
      tan[k] = 0;
      tan[k + 1] = 0;
      continue;
    }
    const a = tan[k]! / d;
    const b = tan[k + 1]! / d;
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      tan[k] = t * a * d;
      tan[k + 1] = t * b * d;
    }
  }
  const out: number[] = [];
  let seg = 0;
  for (let k = 0; k <= n; k++) {
    const xv = at(k);
    if (xv <= x(0)) {
      out.push(y(0));
      continue;
    }
    if (xv >= x(m - 1)) {
      out.push(y(m - 1));
      continue;
    }
    while (xv > x(seg + 1)) seg++;
    const h = x(seg + 1) - x(seg);
    const t = (xv - x(seg)) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const v =
      (2 * t3 - 3 * t2 + 1) * y(seg) +
      (t3 - 2 * t2 + t) * h * tan[seg]! +
      (-2 * t3 + 3 * t2) * y(seg + 1) +
      (t3 - t2) * h * tan[seg + 1]!;
    out.push(clamp01(v));
  }
  return out;
}

/** Normalises an editor curve: identity becomes `[]` so unchanged params stay equal. */
export function normalizeCurve(points: readonly CurvePoint[]): CurvePoint[] {
  const identity =
    points.length === 0 ||
    (points.every(([x, y]) => Math.abs(x - y) < 1e-6) &&
      points.some(([x]) => x <= 1e-6) &&
      points.some(([x]) => x >= 1 - 1e-6));
  return identity ? [] : points.map(([x, y]) => [round3(x), round3(y)]);
}

const round3 = (v: number) => Math.round(v * 1000) / 1000;
