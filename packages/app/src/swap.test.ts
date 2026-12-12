import { expect, it } from 'vitest';
import { heightfieldMesh, prusaSwapXml, solveSwap, swapSchedule } from './swap';

it('projects colour stacks onto discrete global bands and emits only reachable swaps', () => {
  const plan = solveSwap(
    new Uint8Array([0, 2, 4, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    { c: [1, 0, 0], m: [0, 1, 0], y: [0, 0, 1], k: [1, 1, 1] },
    ['c', 'm', 'y', 'k'],
    { c: 0.4, m: 0, y: 0.4, k: 0.4 },
    0.1,
  );
  expect(plan.boundaries).toEqual([0, 0.4, 0.4, 0.8, 1.2000000000000002]);
  expect(Array.from(plan.tops, (v) => Math.round(v * 10))).toEqual([0, 2, 4]);
  const schedule = swapSchedule(
    ['c', 'm', 'y', 'k'],
    ['Cyan', 'Magenta', 'Yellow', 'Black'],
    'White',
    0.6,
    plan.boundaries,
    0.1,
    0.4,
  );
  expect(schedule).toContain('After layer 6 (z = 0.60 mm), swap to **Cyan**');
  expect(schedule).not.toMatch(/Magenta|Yellow|Black/);
  const xml = prusaSwapXml(
    ['#00aaff', '#da109d', '#dddd00', '#000000'],
    0.6,
    plan.boundaries,
    0.1,
    0.4,
  );
  expect(xml).toContain('<mode value="SingleExtruder"/>');
  expect(xml).toContain('print_z="0.700000" type="0" extruder="1" color="#00aaff"');
  expect(xml.match(/<code /g)).toHaveLength(1);
});

it('builds a closed, outward-facing heightfield without dropped faces', () => {
  const { indices, positions } = heightfieldMesh(new Float32Array(6).fill(1), 3, 2, 2, 1, 1);
  const edges = new Map<string, number[]>();
  let volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.slice(i, i + 3) as Iterable<number>;
    for (const [u, v] of [
      [a!, b!],
      [b!, c!],
      [c!, a!],
    ] as const) {
      expect(u).not.toBe(v);
      const key = `${Math.min(u, v)}:${Math.max(u, v)}`;
      const uses = edges.get(key) ?? [];
      uses.push(Math.sign(u - v));
      edges.set(key, uses);
    }
    const ax = a! * 3,
      bx = b! * 3,
      cx = c! * 3;
    for (let j = 0; j < 3; j++) {
      const k = (j + 1) % 3,
        l = (j + 2) % 3;
      volume +=
        positions[ax + j]! *
        (positions[bx + k]! * positions[cx + l]! - positions[bx + l]! * positions[cx + k]!);
    }
  }
  expect(indices.length / 3).toBe(20);
  for (const uses of edges.values()) expect(uses.sort()).toEqual([-1, 1]);
  expect(volume / 6).toBeCloseTo(4);
});
