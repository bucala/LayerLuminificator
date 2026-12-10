import type { ManifoldSpikeCase, ManifoldSpikeResult, MeshPayload } from '@ll/schemas';
import type { ManifoldToplevel } from 'manifold-3d';
import type { EngineCore } from './core';

export type ManifoldLoader = () => Promise<ManifoldToplevel>;

let cached: Promise<ManifoldToplevel> | undefined;

function loadOnce(load: ManifoldLoader): Promise<ManifoldToplevel> {
  cached ??= load().then((m) => {
    m.setup();
    return m;
  });
  return cached;
}

/**
 * Phase 0 spike: proves Manifold runs inside our worker, that its booleans
 * produce meshes our own validator accepts, and how long a relief + accessory
 * union takes.
 */
export async function runManifoldSpike(
  engine: EngineCore,
  load: ManifoldLoader,
): Promise<ManifoldSpikeResult> {
  const t0 = performance.now();
  let wasm: ManifoldToplevel;
  try {
    wasm = await loadOnce(load);
  } catch (error) {
    return { loadMs: performance.now() - t0, cases: [], error: String(error) };
  }
  const loadMs = performance.now() - t0;
  const { Manifold, Mesh } = wasm;
  const cases: ManifoldSpikeCase[] = [];

  const measure = (
    name: string,
    inputTriangles: number,
    build: () => InstanceType<typeof Manifold>,
  ) => {
    const start = performance.now();
    const result = build();
    try {
      const status = result.status();
      const mesh = result.getMesh();
      const elapsedMs = performance.now() - start;
      const report = engine.validate(mesh.vertProperties, mesh.triVerts);
      cases.push({
        name,
        ok: status === 'NoError' && report.isWatertight,
        status,
        inputTriangles,
        outputTriangles: result.numTri(),
        genus: result.genus(),
        volume: result.volume(),
        elapsedMs,
        validatorWatertight: report.isWatertight,
      });
    } finally {
      result.delete();
    }
  };

  const toManifold = (m: MeshPayload) =>
    new Manifold(new Mesh({ numProp: 3, vertProperties: m.positions, triVerts: m.indices }));

  try {
    const cube = Manifold.cube([20, 20, 20], true);
    const sphere = Manifold.sphere(12, 96);
    measure('cube minus sphere', cube.numTri() + sphere.numTri(), () => cube.subtract(sphere));
    cube.delete();
    sphere.delete();

    // Hanging tab fused onto a ~120k-triangle relief: the accessory pattern used by later phases.
    const sheet = engine.buildTestSheet({
      widthMm: 60,
      heightMm: 40,
      pitch: 0.2,
      tMin: 0.8,
      tMax: 3,
    });
    const relief = toManifold(sheet.mesh);
    const tab = Manifold.cube([12, 8, 2]).translate([24, -6, 0]);
    measure('relief + tab union', sheet.triangleCount + tab.numTri(), () => relief.add(tab));
    relief.delete();
    tab.delete();
  } catch (error) {
    return { loadMs, cases, error: String(error) };
  }
  return { loadMs, cases };
}
