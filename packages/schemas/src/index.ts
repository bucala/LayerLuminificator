import { z } from 'zod';

/** Crop rectangle in normalised coordinates of the rotated canvas. */
export const CropRectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().gt(0).max(1),
    h: z.number().gt(0).max(1),
  })
  .refine((c) => c.x + c.w <= 1 + 1e-9 && c.y + c.h <= 1 + 1e-9, {
    message: 'crop must stay inside the picture',
  });
export type CropRect = z.infer<typeof CropRectSchema>;

/** Mirrors `ll_image::ImageAdjust`. */
export const ImageAdjustSchema = z.object({
  crop: CropRectSchema,
  /** Clockwise quarter turns. */
  rotateQuarter: z.number().int().min(0).max(3),
  /** Additional clockwise rotation in degrees. */
  rotateDeg: z.number().min(-45).max(45),
  mirror: z.boolean(),
  invert: z.boolean(),
  brightness: z.number().min(-1).max(1),
  contrast: z.number().min(0).max(4),
  gamma: z.number().min(0.1).max(5),
  /** Tone curve control points (perceptual x → y), applied after gamma; empty = identity. */
  curve: z.array(z.tuple([z.number().min(0).max(1), z.number().min(0).max(1)])).max(16),
  /** Unsharp-mask strength; 0 disables sharpening. */
  sharpenAmount: z.number().min(0).max(5),
  sharpenRadiusMm: z.number().min(0.05).max(5),
  smoothingMm: z.number().min(0).max(3),
});
export type ImageAdjust = z.infer<typeof ImageAdjustSchema>;

/** Mirrors `ll_image::ThicknessMapping`. */
export const ThicknessMappingSchema = z
  .object({
    mode: z.enum(['linear', 'beerLambert']),
    tMin: z.number().min(0.2).max(10),
    tMax: z.number().min(0.3).max(20),
    /** Transmission distance: thickness at which 1% of the light passes. */
    tdMm: z.number().min(0.1).max(50),
  })
  .refine((m) => m.tMax > m.tMin, {
    message: 'maximum thickness must exceed minimum',
    path: ['tMax'],
  });
export type ThicknessMapping = z.infer<typeof ThicknessMappingSchema>;

export const ShapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('flat'), orientation: z.enum(['upright', 'lying']) }),
  z.object({ kind: z.literal('curved'), arcDeg: z.number().min(5).max(180) }),
  /** Closed ring; diameters of the back (outer when `reliefInside`) surface. */
  z.object({
    kind: z.literal('lampshade'),
    topDiameterMm: z.number().min(20).max(500),
    bottomDiameterMm: z.number().min(20).max(500),
    reliefInside: z.boolean(),
  }),
  /** Shield for a plug-in night light; `arcDeg` 0 is flat. The tab hangs below the panel. */
  z.object({
    kind: z.literal('nightLight'),
    arcDeg: z.number().min(0).max(180),
    tabWidthMm: z.number().min(0).max(200),
    tabHeightMm: z.number().min(0).max(50),
  }),
]);
export type Shape = z.infer<typeof ShapeSchema>;
export type ShapeKind = Shape['kind'];

export const BorderSchema = z.object({
  widthMm: z.number().min(0).max(50),
  /** `null` uses the maximum relief thickness. */
  thicknessMm: z.number().min(0.2).max(20).nullable(),
});

export const HolesSchema = z.object({
  count: z.number().int().min(0).max(2),
  diameterMm: z.number().min(1).max(20),
  offsetMm: z.number().min(1).max(50),
  padMm: z.number().min(0).max(10),
});

export const BaseSchema = z.object({
  heightMm: z.number().min(0).max(50),
  frontMm: z.number().min(0).max(30),
  backMm: z.number().min(0).max(30),
});

/** Mirrors `ll_generators::Outline`: the part's outline around the picture. */
export const OutlineSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rect') }),
  z.object({ kind: z.literal('ellipse') }),
  z.object({ kind: z.literal('heart') }),
  /** Opaque pixels of a picture with transparency. */
  z.object({
    kind: z.literal('alpha'),
    threshold: z.number().min(0).max(1),
    smoothingMm: z.number().min(0).max(5),
  }),
  /** Pixels darker (`keepDark`) or brighter than a threshold of the toned picture. */
  z.object({
    kind: z.literal('luminance'),
    threshold: z.number().min(0).max(1),
    keepDark: z.boolean(),
    smoothingMm: z.number().min(0).max(5),
  }),
]);
export type Outline = z.infer<typeof OutlineSchema>;
export type OutlineKind = Outline['kind'];

/** Mirrors `ll_generators::LithophaneParams`. */
export const LithophaneParamsSchema = z.object({
  shape: ShapeSchema,
  /** For lampshades: the mean circumference (derived from the diameters). */
  widthMm: z.number().min(5).max(1600),
  heightMm: z.number().min(5).max(500),
  /** Node spacing (print resolution) in mm. */
  pitch: z.number().min(0.05).max(2),
  image: ImageAdjustSchema,
  mapping: ThicknessMappingSchema,
  border: BorderSchema,
  holes: HolesSchema,
  base: BaseSchema,
  outline: OutlineSchema,
});
export type LithophaneParams = z.infer<typeof LithophaneParamsSchema>;

export const DEFAULT_IMAGE_ADJUST: ImageAdjust = {
  crop: { x: 0, y: 0, w: 1, h: 1 },
  rotateQuarter: 0,
  rotateDeg: 0,
  mirror: false,
  invert: false,
  brightness: 0,
  contrast: 1,
  gamma: 1,
  curve: [],
  sharpenAmount: 0,
  sharpenRadiusMm: 0.5,
  smoothingMm: 0.1,
};

export const DEFAULT_LITHOPHANE: LithophaneParams = {
  shape: { kind: 'flat', orientation: 'upright' },
  widthMm: 120,
  heightMm: 80,
  pitch: 0.15,
  image: DEFAULT_IMAGE_ADJUST,
  mapping: { mode: 'beerLambert', tMin: 0.8, tMax: 3.0, tdMm: 3.0 },
  border: { widthMm: 3, thicknessMm: null },
  holes: { count: 0, diameterMm: 4, offsetMm: 5, padMm: 2 },
  base: { heightMm: 0, frontMm: 3, backMm: 3 },
  outline: { kind: 'rect' },
};

/** Grid nodes along a length; must match `ll_generators::grid_size`. */
export function gridSize(lengthMm: number, pitch: number): number {
  return Math.max(1, Math.round(lengthMm / pitch)) + 1;
}

/** Relief triangles dominate the total; walls, back and holes add a few thousand. */
export function estimateTriangles(p: Pick<LithophaneParams, 'widthMm' | 'heightMm' | 'pitch'>) {
  const w = gridSize(p.widthMm, p.pitch);
  const h = gridSize(p.heightMm, p.pitch);
  return 2 * (w - 1) * (h - 1) + 4 * (w + h);
}

/** Single-channel linear-light luminance image, `Y · 65535`, row 0 at the top. */
export interface LumaImageData {
  width: number;
  height: number;
  data: Uint16Array;
  /** Coverage `a · 65535`, same size; only present when the picture has transparency. */
  alpha?: Uint16Array;
}

export interface PreparedImage {
  /** Working copy used for final meshes (long side capped). */
  full: LumaImageData;
  /** Small copy for live previews and the crop editor. */
  preview: LumaImageData;
  /** Size of the decoded original before any cap. */
  sourceWidth: number;
  sourceHeight: number;
}

/** Mirrors `ll_core::ValidationReport` (serialised in camelCase). */
export const ValidationReportSchema = z.object({
  vertexCount: z.number().int().nonnegative(),
  triangleCount: z.number().int().nonnegative(),
  edgeCount: z.number().int().nonnegative(),
  boundaryEdges: z.number().int().nonnegative(),
  nonManifoldEdges: z.number().int().nonnegative(),
  inconsistentEdges: z.number().int().nonnegative(),
  degenerateTriangles: z.number().int().nonnegative(),
  duplicateTriangles: z.number().int().nonnegative(),
  invalidIndices: z.number().int().nonnegative(),
  nonFiniteVertices: z.number().int().nonnegative(),
  shells: z.number().int().nonnegative(),
  eulerCharacteristic: z.number().int(),
  genus: z.number().int().nullable(),
  signedVolume: z.number(),
  isWatertight: z.boolean(),
});

export type ValidationReport = z.infer<typeof ValidationReportSchema>;

export interface MeshPayload {
  /** xyz interleaved, mm, Z-up. */
  positions: Float32Array;
  /** Three per triangle, CCW seen from outside. */
  indices: Uint32Array;
  /** Per-vertex material thickness in mm. */
  thickness: Float32Array;
}

export interface BuildTimings {
  imageMs: number;
  meshMs: number;
  copyMs: number;
  validateMs: number;
}

/** Toned picture over the image region, perceptual grey, row 0 = bottom. */
export interface ProcessedPreview {
  width: number;
  height: number;
  data: Uint8Array;
}

export interface LithophaneResult {
  mesh: MeshPayload;
  triangleCount: number;
  grid: { width: number; height: number; pitch: number };
  processed: ProcessedPreview;
  timings: BuildTimings;
  validation: ValidationReport | null;
}

export interface EngineDiagnostics {
  engineVersion: string;
  crossOriginIsolated: boolean;
  sharedArrayBuffer: boolean;
  hardwareConcurrency: number;
  wasmSimd: boolean;
}

export interface ManifoldSpikeCase {
  name: string;
  /** Manifold reported `NoError` and our own validator agrees the output is watertight. */
  ok: boolean;
  status: string;
  inputTriangles: number;
  outputTriangles: number;
  genus: number;
  volume: number;
  elapsedMs: number;
  validatorWatertight: boolean;
}

export interface ManifoldSpikeResult {
  loadMs: number;
  cases: ManifoldSpikeCase[];
  error?: string;
}

export interface BuildOptions {
  validate?: boolean;
}

/** API exposed by each engine worker. */
export interface EngineApi {
  diagnostics(): Promise<EngineDiagnostics>;
  /** Decodes an encoded picture (PNG/JPEG/WebP) into luminance images. */
  prepareImage(bytes: Uint8Array, maxSide: number, previewSide: number): Promise<PreparedImage>;
  demoImage(width: number, height: number, previewSide: number): Promise<PreparedImage>;
  buildLithophane(
    image: LumaImageData,
    params: LithophaneParams,
    options?: BuildOptions,
  ): Promise<LithophaneResult>;
  writeStl(positions: Float32Array, indices: Uint32Array, header: string): Promise<Uint8Array>;
  write3mf(positions: Float32Array, indices: Uint32Array, title: string): Promise<Uint8Array>;
  manifoldSpike(): Promise<ManifoldSpikeResult>;
}
