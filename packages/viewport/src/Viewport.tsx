import { type ComponentRef, useEffect, useMemo, useRef } from 'react';

import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Grid, OrbitControls } from '@react-three/drei';
import { Box3, Object3D, type PerspectiveCamera, Sphere, Vector3 } from 'three';

import type { MeshPayload } from '@ll/schemas';
import {
  applyBacklight,
  createBacklightMaterial,
  DEFAULT_BACKLIGHT,
  type BacklightSettings,
} from './backlight';
import { buildGeometry, thicknessRange } from './geometry';
import { createHeatmapMaterial } from './heatmap';

// The whole app is Z-up to match slicers; Three.js defaults to Y-up.
Object3D.DEFAULT_UP.set(0, 0, 1);

export type RenderMode = 'backlight' | 'shaded' | 'heatmap' | 'wireframe';

export interface ViewportStats {
  fps: number;
  frameMs: number;
  triangles: number;
  drawCalls: number;
  renderer: string;
}

export interface ViewportProps {
  mesh: MeshPayload | null;
  /** Accessory parts (housing, spider…), drawn opaque beside the lithophane. */
  parts?: readonly MeshPayload[];
  mode: RenderMode;
  backlight?: BacklightSettings;
  /** Heatmap colour range in mm; defaults to the mesh's own range. */
  heatmapRange?: [number, number];
  onStats?: (stats: ViewportStats) => void;
  className?: string;
}

export function Viewport({
  mesh,
  parts,
  mode,
  backlight,
  heatmapRange,
  onStats,
  className,
}: ViewportProps) {
  const dark = mode === 'backlight';
  return (
    <div className={className}>
      <Canvas
        camera={{ fov: 35, near: 0.5, far: 5000, position: [60, -260, 90] }}
        gl={{ antialias: true, powerPreference: 'high-performance' }}
        dpr={[1, 2]}
      >
        <color attach="background" args={[dark ? '#050506' : '#14161a']} />
        <hemisphereLight args={['#f2f4f7', '#2a2d33', 1.1]} />
        <directionalLight position={[80, -160, 200]} intensity={1.6} />
        {!dark && (
          <Grid
            rotation={[Math.PI / 2, 0, 0]}
            cellSize={10}
            sectionSize={50}
            infiniteGrid
            fadeDistance={800}
            cellColor="#2b2f36"
            sectionColor="#3b414a"
          />
        )}
        {mesh && (
          <MeshView
            mesh={mesh}
            parts={parts ?? NO_PARTS}
            mode={mode}
            backlight={backlight ?? DEFAULT_BACKLIGHT}
            heatmapRange={heatmapRange}
          />
        )}
        {onStats && <StatsProbe onStats={onStats} />}
      </Canvas>
    </div>
  );
}

const NO_PARTS: readonly MeshPayload[] = [];

function MeshView({
  mesh,
  parts,
  mode,
  backlight,
  heatmapRange,
}: {
  mesh: MeshPayload;
  parts: readonly MeshPayload[];
  mode: RenderMode;
  backlight: BacklightSettings;
  heatmapRange: [number, number] | undefined;
}) {
  const geometry = useMemo(() => buildGeometry(mesh), [mesh]);
  const partGeometries = useMemo(() => parts.map(buildGeometry), [parts]);
  useEffect(() => () => partGeometries.forEach((g) => g.dispose()), [partGeometries]);
  const heatmap = useMemo(() => createHeatmapMaterial(), []);
  const lit = useMemo(() => createBacklightMaterial(), []);
  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => heatmap.dispose(), [heatmap]);
  useEffect(() => () => lit.dispose(), [lit]);

  useEffect(() => {
    const [min, max] = heatmapRange ?? thicknessRange(mesh.thickness);
    heatmap.uniforms.uMin!.value = min;
    heatmap.uniforms.uMax!.value = max;
  }, [mesh, heatmap, heatmapRange]);

  useEffect(() => applyBacklight(lit, backlight), [lit, backlight]);

  const fit = useMemo(() => {
    const box = new Box3();
    for (const g of [geometry, ...partGeometries]) if (g.boundingBox) box.union(g.boundingBox);
    const sphere = box.isEmpty()
      ? new Sphere(new Vector3(), 50)
      : box.getBoundingSphere(new Sphere());
    return { center: sphere.center, radius: sphere.radius };
  }, [geometry, partGeometries]);

  const custom = mode === 'heatmap' ? heatmap : mode === 'backlight' ? lit : undefined;
  return (
    <>
      <FitCamera geometryKey={geometry.uuid} center={fit.center} radius={fit.radius} />
      {partGeometries.map((g) => (
        <mesh key={g.uuid} geometry={g}>
          <meshStandardMaterial
            color={mode === 'backlight' ? '#2a2c31' : '#8f9aa8'}
            roughness={0.7}
            metalness={0}
            flatShading
            wireframe={mode === 'wireframe'}
          />
        </mesh>
      ))}
      <mesh geometry={geometry} material={custom}>
        {!custom && (
          <meshStandardMaterial
            color="#d9d6cf"
            roughness={0.55}
            metalness={0}
            flatShading
            wireframe={mode === 'wireframe'}
          />
        )}
      </mesh>
    </>
  );
}

const FRONT_VIEW = new Vector3(0.28, -1, 0.32).normalize();

export function FitCamera({
  geometryKey,
  center,
  radius,
  direction = FRONT_VIEW,
}: {
  geometryKey: string;
  center: Vector3;
  radius: number;
  direction?: Vector3;
}) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const fitAspect = useThree(({ size }) =>
    size.width > 0 && size.height > 0 ? Math.min(1, size.width / size.height) : 1,
  );
  const controls = useRef<ComponentRef<typeof OrbitControls>>(null);

  const fitted = useRef<{ radius: number; aspect: number; distance: number } | null>(null);

  useEffect(() => {
    // Refit only when the model size changes noticeably, so rebuilding with new
    // tone settings (or swapping preview for final) keeps the user's camera.
    const previous = fitted.current;
    const refitModel = !previous || Math.abs(previous.radius - radius) / radius >= 0.05;
    if (!refitModel && previous.aspect === fitAspect) return;
    const fitRadius = refitModel ? radius : previous.radius;
    const halfFov = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * fitAspect);
    const distance = fitRadius / Math.sin(halfFov);
    fitted.current = { radius: fitRadius, aspect: fitAspect, distance };
    const orbit = controls.current;
    if (refitModel || !orbit) {
      camera.position.copy(center).addScaledVector(direction, distance * 1.05);
      orbit?.target.copy(center);
    } else {
      camera.position.sub(orbit.target).multiplyScalar(distance / previous.distance);
      camera.position.add(orbit.target);
    }
    camera.near = Math.max(0.1, distance / 100);
    camera.far = distance * 20;
    camera.updateProjectionMatrix();
    orbit?.update();
  }, [geometryKey, center, radius, camera, direction, fitAspect]);

  return <OrbitControls ref={controls} makeDefault enableDamping dampingFactor={0.12} />;
}

export function StatsProbe({ onStats }: { onStats: (s: ViewportStats) => void }) {
  const gl = useThree((s) => s.gl);
  const acc = useRef({ frames: 0, start: performance.now() });
  const renderer = useMemo(() => {
    const ctx = gl.getContext();
    const ext = ctx.getExtension('WEBGL_debug_renderer_info');
    return String(
      ext ? ctx.getParameter(ext.UNMASKED_RENDERER_WEBGL) : ctx.getParameter(ctx.RENDERER),
    );
  }, [gl]);

  useFrame(() => {
    const a = acc.current;
    a.frames += 1;
    const now = performance.now();
    const elapsed = now - a.start;
    if (elapsed >= 500) {
      onStats({
        fps: (a.frames * 1000) / elapsed,
        frameMs: elapsed / a.frames,
        triangles: gl.info.render.triangles,
        drawCalls: gl.info.render.calls,
        renderer,
      });
      a.frames = 0;
      a.start = now;
    }
  });
  return null;
}
