import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ll from '@ll/engine-wasm';
import { createEngineCore } from '@ll/engine-worker';
import type { BuildResult, TestSheetParams } from '@ll/schemas';

const require = createRequire(import.meta.url);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const goldenDir = join(repoRoot, 'fixtures', 'golden');

interface GoldenCase {
  name: string;
  kind: 'testSheet';
  params: TestSheetParams;
}

interface GoldenRecord {
  triangleCount: number;
  vertexCount: number;
  positionsSha256: string;
  indicesSha256: string;
  thicknessSha256: string;
  bounds: { min: number[]; max: number[] };
  validation: {
    isWatertight: boolean;
    shells: number;
    genus: number | null;
    eulerCharacteristic: number;
    signedVolume: number;
  };
}

function sha256(view: ArrayBufferView): string {
  return createHash('sha256')
    .update(new Uint8Array(view.buffer, view.byteOffset, view.byteLength))
    .digest('hex');
}

function bounds(positions: Float32Array) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return { min: min.map(round), max: max.map(round) };
}

function record(r: BuildResult): GoldenRecord {
  const v = r.validation!;
  return {
    triangleCount: r.triangleCount,
    vertexCount: r.mesh.positions.length / 3,
    positionsSha256: sha256(r.mesh.positions),
    indicesSha256: sha256(r.mesh.indices),
    thicknessSha256: sha256(r.mesh.thickness),
    bounds: bounds(r.mesh.positions),
    validation: {
      isWatertight: v.isWatertight,
      shells: v.shells,
      genus: v.genus,
      eulerCharacteristic: v.eulerCharacteristic,
      signedVolume: Math.round(v.signedVolume * 1e3) / 1e3,
    },
  };
}

function loadEngine() {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
  return createEngineCore(ll);
}

function golden(update: boolean): number {
  const engine = loadEngine();
  const cases = JSON.parse(readFileSync(join(goldenDir, 'cases.json'), 'utf8')) as GoldenCase[];
  mkdirSync(join(goldenDir, 'expected'), { recursive: true });
  let failures = 0;
  for (const c of cases) {
    const actual = record(engine.buildTestSheet(c.params, { validate: true }));
    const file = join(goldenDir, 'expected', `${c.name}.json`);
    const problems: string[] = [];
    if (!actual.validation.isWatertight) problems.push('mesh is not watertight');
    if (update) {
      writeFileSync(file, JSON.stringify(actual, null, 2) + '\n');
    } else if (!existsSync(file)) {
      problems.push(`missing ${file} (run with --update)`);
    } else {
      const expected = JSON.parse(readFileSync(file, 'utf8')) as GoldenRecord;
      for (const key of Object.keys(expected) as Array<keyof GoldenRecord>) {
        if (JSON.stringify(expected[key]) !== JSON.stringify(actual[key])) {
          problems.push(
            `${key}: expected ${JSON.stringify(expected[key])}, got ${JSON.stringify(actual[key])}`,
          );
        }
      }
    }
    const status = problems.length ? 'FAIL' : update ? 'UPDATED' : 'ok';
    console.log(
      `${status.padEnd(7)} ${c.name.padEnd(16)} ${actual.triangleCount.toLocaleString('en-US').padStart(12)} tris`,
    );
    for (const p of problems) console.log(`        - ${p}`);
    failures += problems.length ? 1 : 0;
  }
  console.log(
    failures ? `\n${failures} golden case(s) failed` : `\nall ${cases.length} golden cases passed`,
  );
  return failures ? 1 : 0;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)]!;
}

function bench(): number {
  const engine = loadEngine();
  const presets: Array<[string, TestSheetParams]> = [
    ['100x75 @0.2', { widthMm: 100, heightMm: 75, pitch: 0.2, tMin: 0.8, tMax: 3 }],
    ['150x100 @0.15', { widthMm: 150, heightMm: 100, pitch: 0.15, tMin: 0.8, tMax: 3 }],
    ['200x150 @0.1', { widthMm: 200, heightMm: 150, pitch: 0.1, tMin: 0.8, tMax: 3 }],
  ];
  engine.buildTestSheet(presets[0]![1]); // warm-up (JIT + memory growth)
  console.log(
    'preset          triangles     mesh ms   copy ms   validate ms   (median of 3, single thread)',
  );
  for (const [label, params] of presets) {
    const runs = Array.from({ length: 3 }, () => engine.buildTestSheet(params, { validate: true }));
    const m = (k: 'meshMs' | 'copyMs' | 'validateMs') =>
      median(runs.map((r) => r.timings[k])).toFixed(0);
    console.log(
      `${label.padEnd(15)} ${runs[0]!.triangleCount.toLocaleString('en-US').padStart(11)} ${m('meshMs').padStart(10)} ${m('copyMs').padStart(9)} ${m('validateMs').padStart(13)}`,
    );
  }
  return 0;
}

const [command, ...args] = process.argv.slice(2);
if (command === 'golden') process.exitCode = golden(args.includes('--update'));
else if (command === 'bench') process.exitCode = bench();
else {
  console.error('usage: llgen <golden [--update] | bench>');
  process.exitCode = 2;
}
