import { useEffect, useMemo } from 'react';

import { Canvas } from '@react-three/fiber';
import { Grid } from '@react-three/drei';
import {
  Box3,
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  RGBAFormat,
  ShaderMaterial,
  Sphere,
  UnsignedByteType,
  Vector3,
} from 'three';

import type { ChromaBody, ChromaParams } from '@ll/schemas';
import { cctToLinearRgb } from './backlight';
import { FitCamera, StatsProbe, type RenderMode, type ViewportStats } from './Viewport';

export interface ChromaAlphas {
  c: [number, number, number];
  m: [number, number, number];
  y: [number, number, number];
  k: [number, number, number];
  w: [number, number, number];
}

export interface ChromaViewProps {
  bodies: ChromaBody[] | null;
  /** Planar C,M,Y,K layer counts, row 0 = top of the picture. */
  layers: Uint8Array | null;
  grid: { width: number; height: number } | null;
  whiteLayers?: number;
  alphas: ChromaAlphas | null;
  params: ChromaParams;
  mode: RenderMode;
  light: { cct: number; intensity: number };
  onStats?: (stats: ViewportStats) => void;
  className?: string;
}

export function ChromaView({
  bodies,
  layers,
  grid,
  whiteLayers,
  alphas,
  params,
  mode,
  light,
  onStats,
  className,
}: ChromaViewProps) {
  const dark = mode === 'backlight';
  const frame = params.borderMm >= 1e-4 ? params.borderMm : 0;
  const W = params.widthMm + 2 * frame;
  const H = params.heightMm + 2 * frame;
  const whiteMm = whiteLayers == null ? params.whiteMm : whiteLayers * params.layerHeightMm;

  const bodyGeometries = useMemo(
    () => (mode === 'backlight' ? [] : (bodies ?? []).map(bodyGeometry)),
    [bodies, mode],
  );
  useEffect(() => () => bodyGeometries.forEach((g) => g.dispose()), [bodyGeometries]);

  const maxZ = useMemo(() => {
    let top = whiteMm;
    if (layers && grid) {
      const n = grid.width * grid.height;
      let max = 0;
      for (let i = 0; i < n; i++) {
        const sum = layers[i]! + layers[n + i]! + layers[2 * n + i]! + layers[3 * n + i]!;
        if (sum > max) max = sum;
      }
      top += max * params.layerHeightMm;
    }
    return top;
  }, [layers, grid, params.layerHeightMm, whiteMm]);

  const fit = useMemo(() => {
    const box = new Box3();
    box.expandByPoint(new Vector3(-W / 2, -H / 2, 0));
    box.expandByPoint(new Vector3(W / 2, H / 2, maxZ));
    const sphere = box.getBoundingSphere(new Sphere());
    return { center: sphere.center, radius: sphere.radius };
  }, [W, H, maxZ]);

  return (
    <div className={className}>
      <Canvas
        camera={{ fov: 35, near: 0.5, far: 5000, position: [40, -160, 120] }}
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
        {dark && layers && grid && alphas ? (
          <ColourPreview
            layers={layers}
            grid={grid}
            alphas={alphas}
            params={params}
            light={light}
            width={W}
            height={H}
            frame={frame}
            whiteMm={whiteMm}
            z={maxZ}
          />
        ) : (
          bodyGeometries.map((g, i) => (
            <mesh key={g.uuid} geometry={g}>
              <meshStandardMaterial
                color={bodies?.[i]?.color ?? '#cccccc'}
                roughness={0.6}
                metalness={0}
                flatShading
                wireframe={mode === 'wireframe'}
              />
            </mesh>
          ))
        )}
        <FitCamera
          geometryKey={fit.radius.toFixed(3)}
          center={fit.center}
          radius={fit.radius}
          direction={PLATE_VIEW}
        />
        {onStats && <StatsProbe onStats={onStats} />}
      </Canvas>
    </div>
  );
}

const PLATE_VIEW = new Vector3(0.05, -0.2, 1).normalize();

function bodyGeometry(body: ChromaBody): BufferGeometry {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(body.positions, 3));
  geometry.setIndex(new BufferAttribute(body.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

const previewVertex = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

// The printed stack seen against the light: per-channel Beer-Lambert products.
const previewFragment = /* glsl */ `
  uniform sampler2D uLayers;
  uniform vec3 uAC;
  uniform vec3 uAM;
  uniform vec3 uAY;
  uniform vec3 uAK;
  uniform vec3 uAW;
  uniform float uLayerH;
  uniform float uWhiteMm;
  uniform float uFrameMm;
  uniform vec3 uLight;
  uniform float uGain;
  uniform vec2 uMargin;
  varying vec2 vUv;

  void main() {
    vec2 uv = (vUv - uMargin) / (1.0 - 2.0 * uMargin);
    vec4 layers = vec4(0.0);
    bool picture = all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)));
    if (picture) {
      layers = texture2D(uLayers, uv) * 255.0;
    }
    vec4 t = layers * uLayerH;
    vec3 trans =
      exp(-uAW * (picture ? uWhiteMm : uFrameMm)) *
      exp(-uAC * t.x) *
      exp(-uAM * t.y) *
      exp(-uAY * t.z) *
      exp(-uAK * t.w);
    vec3 col = uLight * trans * uGain + vec3(0.012);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function ColourPreview({
  layers,
  grid,
  alphas,
  params,
  light,
  width,
  height,
  frame,
  whiteMm,
  z,
}: {
  layers: Uint8Array;
  grid: { width: number; height: number };
  alphas: ChromaAlphas;
  params: ChromaParams;
  light: { cct: number; intensity: number };
  width: number;
  height: number;
  frame: number;
  whiteMm: number;
  z: number;
}) {
  const material = useMemo(() => {
    const n = grid.width * grid.height;
    const rgba = new Uint8Array(n * 4);
    for (let y = 0; y < grid.height; y++) {
      // Row 0 of the layer data is the top of the picture; v = 0 is the bottom.
      const src = (grid.height - 1 - y) * grid.width;
      const dst = y * grid.width;
      for (let x = 0; x < grid.width; x++) {
        rgba[(dst + x) * 4] = layers[src + x]!;
        rgba[(dst + x) * 4 + 1] = layers[n + src + x]!;
        rgba[(dst + x) * 4 + 2] = layers[2 * n + src + x]!;
        rgba[(dst + x) * 4 + 3] = layers[3 * n + src + x]!;
      }
    }
    const texture = new DataTexture(rgba, grid.width, grid.height, RGBAFormat, UnsignedByteType);
    texture.needsUpdate = true;
    const m = new ShaderMaterial({
      uniforms: {
        uLayers: { value: texture },
        uAC: { value: new Vector3(...alphas.c) },
        uAM: { value: new Vector3(...alphas.m) },
        uAY: { value: new Vector3(...alphas.y) },
        uAK: { value: new Vector3(...alphas.k) },
        uAW: { value: new Vector3(...alphas.w) },
        uLayerH: { value: params.layerHeightMm },
        uWhiteMm: { value: whiteMm },
        uFrameMm: { value: z },
        uLight: { value: new Vector3(1, 1, 1) },
        uGain: { value: 1 },
        uMargin: { value: [frame / width, frame / height] },
      },
      vertexShader: previewVertex,
      fragmentShader: previewFragment,
    });
    return m;
  }, [layers, grid, alphas, params.layerHeightMm, width, height, frame, whiteMm, z]);

  useEffect(() => {
    const u = material.uniforms;
    const lightRgb = cctToLinearRgb(light.cct);
    (u.uLight!.value as Vector3).set(...lightRgb);
    const lum =
      0.2126 * lightRgb[0] * Math.exp(-alphas.w[0] * whiteMm) +
      0.7152 * lightRgb[1] * Math.exp(-alphas.w[1] * whiteMm) +
      0.0722 * lightRgb[2] * Math.exp(-alphas.w[2] * whiteMm);
    u.uGain!.value = light.intensity / Math.max(lum, 1e-6);
  }, [material, light, alphas, whiteMm]);

  useEffect(
    () => () => {
      (material.uniforms.uLayers!.value as DataTexture).dispose();
      material.dispose();
    },
    [material],
  );

  return (
    <mesh position={[0, 0, z + 0.05]} material={material}>
      <planeGeometry args={[width, height]} />
    </mesh>
  );
}
