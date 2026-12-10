import { BufferAttribute, BufferGeometry } from 'three';
import type { MeshPayload } from '@ll/schemas';

/** Wraps engine buffers without copying. Normals are not needed: materials shade per face. */
export function buildGeometry(mesh: MeshPayload): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(mesh.positions, 3));
  geometry.setAttribute('thickness', new BufferAttribute(mesh.thickness, 1));
  geometry.setIndex(new BufferAttribute(mesh.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

export function thicknessRange(thickness: Float32Array): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  for (const t of thickness) {
    if (t < min) min = t;
    if (t > max) max = t;
  }
  return Number.isFinite(min) ? [min, max] : [0, 1];
}
