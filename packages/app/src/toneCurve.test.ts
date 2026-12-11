import { describe, expect, it } from 'vitest';
import { normalizeCurve, sampleCurve } from './toneCurve';

describe('sampleCurve', () => {
  it('is the identity for no points and the diagonal', () => {
    expect(sampleCurve([], 4)).toEqual([0, 0.25, 0.5, 0.75, 1]);
    const d = sampleCurve(
      [
        [0, 0],
        [1, 1],
      ],
      10,
    );
    d.forEach((v, k) => expect(v).toBeCloseTo(k / 10, 6));
  });

  it('passes through control points and stays monotone', () => {
    const pts: [number, number][] = [
      [0, 0],
      [0.25, 0.4],
      [0.75, 0.6],
      [1, 1],
    ];
    const s = sampleCurve(pts, 400);
    expect(s[100]).toBeCloseTo(0.4, 5);
    expect(s[300]).toBeCloseTo(0.6, 5);
    for (let k = 1; k < s.length; k++) expect(s[k]!).toBeGreaterThanOrEqual(s[k - 1]! - 1e-9);
  });

  it('normalises identity curves to empty', () => {
    expect(
      normalizeCurve([
        [0, 0],
        [0.5, 0.5],
        [1, 1],
      ]),
    ).toEqual([]);
    expect(
      normalizeCurve([
        [0, 0.1],
        [1, 1],
      ]),
    ).toEqual([
      [0, 0.1],
      [1, 1],
    ]);
  });
});
