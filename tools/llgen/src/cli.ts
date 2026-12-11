import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as ll from '@ll/engine-wasm';
import { createEngineCore, type EngineCore } from '@ll/engine-worker';
import {
  DEFAULT_LITHOPHANE,
  DEFAULT_SPIDER,
  type LithophaneParams,
  type LithophaneResult,
} from '@ll/schemas';

const require = createRequire(import.meta.url);
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const goldenDir = join(repoRoot, 'fixtures', 'golden');

interface GoldenCase {
  name: string;
  kind: 'lithophane';
  /** Size of the built-in demo picture used as input. */
  image: { width: number; height: number };
  /** Merged over `DEFAULT_LITHOPHANE` (one level deep). */
  params: Partial<LithophaneParams>;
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

function record(r: LithophaneResult): GoldenRecord {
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

function loadEngine(): EngineCore {
  ll.initSync({ module: readFileSync(require.resolve('@ll/engine-wasm/ll_wasm_bg.wasm')) });
  return createEngineCore(ll);
}

function merge(overrides: Partial<LithophaneParams>): LithophaneParams {
  const out: Record<string, unknown> = { ...DEFAULT_LITHOPHANE };
  for (const [k, v] of Object.entries(overrides)) {
    const base = (DEFAULT_LITHOPHANE as Record<string, unknown>)[k];
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && k !== 'shape'
        ? { ...(base as object), ...v }
        : v;
  }
  return out as LithophaneParams;
}

function golden(update: boolean): number {
  const engine = loadEngine();
  const cases = JSON.parse(readFileSync(join(goldenDir, 'cases.json'), 'utf8')) as GoldenCase[];
  mkdirSync(join(goldenDir, 'expected'), { recursive: true });
  let failures = 0;
  for (const c of cases) {
    const picture = engine.demoImage(c.image.width, c.image.height, 16);
    const actual = record(
      engine.buildLithophane(picture.full, merge(c.params), { validate: true }),
    );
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
      `${status.padEnd(7)} ${c.name.padEnd(20)} ${actual.triangleCount.toLocaleString('en-US').padStart(12)} tris`,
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
  // A 3000 x 2000 picture stands in for a decoded photo (capped working copy).
  const photo = engine.demoImage(3000, 2000, 768).full;
  const presets: Array<[string, Partial<LithophaneParams>]> = [
    ['flat 100x75 @0.2', { widthMm: 100, heightMm: 75, pitch: 0.2 }],
    ['flat 150x100 @0.15', { widthMm: 150, heightMm: 100, pitch: 0.15 }],
    [
      'curved 150x100 @0.15',
      { widthMm: 150, heightMm: 100, pitch: 0.15, shape: { kind: 'curved', arcDeg: 120 } },
    ],
    ['flat 200x150 @0.1', { widthMm: 200, heightMm: 150, pitch: 0.1 }],
    [
      'heart 150x100 @0.15',
      { widthMm: 150, heightMm: 100, pitch: 0.15, outline: { kind: 'heart' } },
    ],
    [
      'lampshade 80mm @0.15',
      {
        widthMm: 251.3,
        heightMm: 100,
        pitch: 0.15,
        shape: {
          kind: 'lampshade',
          topDiameterMm: 80,
          bottomDiameterMm: 80,
          reliefInside: true,
          spider: DEFAULT_SPIDER,
        },
      },
    ],
  ];
  engine.buildLithophane(photo, merge(presets[0]![1])); // warm-up (JIT + memory growth)
  console.log(
    'preset                  triangles  image ms  mesh ms  copy ms  validate ms  stl ms   (median of 3, single thread)',
  );
  for (const [label, overrides] of presets) {
    const params = merge(overrides);
    const runs = Array.from({ length: 3 }, () => {
      const r = engine.buildLithophane(photo, params, { validate: true });
      const t0 = performance.now();
      engine.writeStl(r.mesh.positions, r.mesh.indices, 'bench');
      return { r, stlMs: performance.now() - t0 };
    });
    const m = (k: 'imageMs' | 'meshMs' | 'copyMs' | 'validateMs') =>
      median(runs.map((x) => x.r.timings[k])).toFixed(0);
    const stl = median(runs.map((x) => x.stlMs)).toFixed(0);
    console.log(
      `${label.padEnd(22)} ${runs[0]!.r.triangleCount.toLocaleString('en-US').padStart(11)} ${m('imageMs').padStart(9)} ${m('meshMs').padStart(8)} ${m('copyMs').padStart(8)} ${m('validateMs').padStart(12)} ${stl.padStart(7)}`,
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
