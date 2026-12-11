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

/** Lamp-fitting hole sizes (mm) for spiders and collars. */
export const FITTING_HOLE_MM = { e14: 29.5, e27: 40.5 } as const;

/** Spider that sits in the top opening of a lampshade and holds a lamp fitting. */
export const SpiderSchema = z.object({
  kind: z.enum(['none', 'e14', 'e27', 'custom']),
  /** Hub hole for `custom`; presets use `FITTING_HOLE_MM`. */
  holeDiameterMm: z.number().min(5).max(120),
  spokes: z.number().int().min(3).max(6),
});
export type Spider = z.infer<typeof SpiderSchema>;
export const DEFAULT_SPIDER: Spider = { kind: 'none', holeDiameterMm: 29.5, spokes: 3 };

/**
 * Flange across a sphere's bottom opening. Presets add clearance in the
 * engine: E14 29.5 mm, E27 40.5 mm, puck = diameter + 1 mm; `custom` is exact.
 */
export const CollarSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('none') }),
  z.object({ kind: z.literal('e14') }),
  z.object({ kind: z.literal('e27') }),
  z.object({ kind: z.literal('puck'), diameterMm: z.number().min(20).max(200) }),
  z.object({ kind: z.literal('custom'), holeDiameterMm: z.number().min(5).max(250) }),
]);
export type Collar = z.infer<typeof CollarSchema>;

export const ShapeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('flat'), orientation: z.enum(['upright', 'lying']) }),
  z.object({ kind: z.literal('curved'), arcDeg: z.number().min(5).max(180) }),
  /** Closed ring; diameters of the back (outer when `reliefInside`) surface. */
  z.object({
    kind: z.literal('lampshade'),
    topDiameterMm: z.number().min(20).max(500),
    bottomDiameterMm: z.number().min(20).max(500),
    reliefInside: z.boolean(),
    spider: SpiderSchema.default(DEFAULT_SPIDER),
  }),
  /** Shield for a plug-in night light; `arcDeg` 0 is flat. The tab hangs below the panel. */
  z.object({
    kind: z.literal('nightLight'),
    arcDeg: z.number().min(0).max(180),
    tabWidthMm: z.number().min(0).max(200),
    tabHeightMm: z.number().min(0).max(50),
  }),
  /**
   * Sphere / moon lamp standing on its bottom opening. `diameterMm` is the
   * back surface (outside when `reliefInside`); `openingDeg` is the polar
   * angle of the opening, measured from the bottom pole. Width and height
   * are derived (see `spherePictureSize`).
   */
  z.object({
    kind: z.literal('sphere'),
    diameterMm: z.number().min(30).max(300),
    openingDeg: z.number().min(10).max(90),
    reliefInside: z.boolean(),
    collar: CollarSchema,
  }) /**
   * Flat front panel plus a housing that holds it in a groove. `sides` 5 adds
   * a lid; 4 leaves the top open. The diffuser is a thin plate in a second
   * groove behind the panel.
   */,
  z.object({
    kind: z.literal('lightBox'),
    sides: z.union([z.literal(4), z.literal(5)]),
    depthMm: z.number().min(25).max(200),
    wallMm: z.number().min(1.2).max(6),
    ledChannel: z.boolean(),
    diffuser: z.boolean(),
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

export const DEFAULT_LIGHT_BOX = {
  kind: 'lightBox',
  sides: 5,
  depthMm: 40,
  wallMm: 2.4,
  ledChannel: true,
  diffuser: true,
} as const satisfies Shape;

export const DEFAULT_SPHERE = {
  kind: 'sphere',
  diameterMm: 120,
  openingDeg: 45,
  reliefInside: true,
  collar: { kind: 'e27' },
} as const satisfies Shape;

/** Picture size on a sphere; mirrors `ll_generators::sphere_picture_size`. */
export function spherePictureSize(
  diameterMm: number,
  openingDeg: number,
  borderWidthMm: number,
): { widthMm: number; heightMm: number } {
  return {
    widthMm: Math.PI * diameterMm,
    heightMm:
      (diameterMm / 2) * (Math.PI - (openingDeg * Math.PI) / 180) - 2 * Math.max(borderWidthMm, 1),
  };
}

/** One CMYKW filament: display colour, transmission distance, optional calibrated absorption. */
export const FilamentSchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** Display colour, `#rrggbb`. */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'expected a colour like #00aeef'),
  /** Transmission distance: thickness at which 1% of the light passes. */
  tdMm: z.number().min(0.1).max(50),
  /**
   * Calibrated absorption per linear-RGB channel (mm⁻¹), from the step-wedge
   * wizard; `null` derives it from the TD and the display colour.
   */
  alphaMm: z
    .tuple([z.number().min(0).max(50), z.number().min(0).max(50), z.number().min(0).max(50)])
    .nullable(),
});
export type Filament = z.infer<typeof FilamentSchema>;

export const CHROMA_CHANNELS = ['c', 'm', 'y', 'k'] as const;
export const ChromaChannelSchema = z.enum(CHROMA_CHANNELS);
export type ChromaChannel = z.infer<typeof ChromaChannelSchema>;

/** Mirrors `ll_color::ChromaParams`. */
export const ChromaParamsSchema = z.object({
  /** Picture area; the white frame (`borderMm`) is added outside it. */
  widthMm: z.number().min(10).max(400),
  heightMm: z.number().min(10).max(400),
  /** Pixel pitch; at least the nozzle diameter so each region is printable. */
  pixelMm: z.number().min(0.2).max(2),
  layerHeightMm: z.number().min(0.04).max(0.3),
  image: ImageAdjustSchema,
  filaments: z.object({
    c: FilamentSchema,
    m: FilamentSchema,
    y: FilamentSchema,
    k: FilamentSchema,
  }),
  /** White backing and diffuser, printed last (top). */
  white: FilamentSchema,
  whiteMm: z.number().min(0.2).max(3),
  /** Maximum thickness per colour layer stack (mm). */
  maxMm: z.object({
    c: z.number().min(0).max(3),
    m: z.number().min(0).max(3),
    y: z.number().min(0).max(3),
    k: z.number().min(0).max(3),
  }),
  /** Grey-component replacement: pushes neutral darkening into black. */
  gcr: z.number().min(0).max(2),
  regularization: z.number().min(0).max(1),
  /** Maps picture white to this fraction of the white-backing transmission. */
  exposure: z.number().min(0.05).max(1),
  dither: z.boolean(),
  /** Stacking order from the viewing face (bed) towards the light. */
  order: z
    .tuple([ChromaChannelSchema, ChromaChannelSchema, ChromaChannelSchema, ChromaChannelSchema])
    .refine((o) => new Set(o).size === 4, { message: 'each colour exactly once' }),
  /** Morphological cleanup: smallest surviving feature (mm). */
  minFeatureMm: z.number().min(0).max(3),
  borderMm: z.number().min(0).max(20),
});
export type ChromaParams = z.infer<typeof ChromaParamsSchema>;

const filament = (name: string, color: string, tdMm: number): Filament => ({
  name,
  color,
  tdMm,
  alphaMm: null,
});

export const DEFAULT_CHROMA_FILAMENTS: ChromaParams['filaments'] = {
  c: filament('Cyan PLA', '#00aeef', 3),
  m: filament('Magenta PLA', '#ec008c', 3),
  y: filament('Yellow PLA', '#fff200', 4.5),
  k: filament('Black PLA', '#2b2b2b', 0.8),
};

export const DEFAULT_CHROMA: ChromaParams = {
  widthMm: 100,
  heightMm: 75,
  pixelMm: 0.4,
  layerHeightMm: 0.08,
  image: DEFAULT_IMAGE_ADJUST,
  filaments: DEFAULT_CHROMA_FILAMENTS,
  white: filament('White PLA', '#f4f1ea', 2.5),
  whiteMm: 0.6,
  maxMm: { c: 0.6, m: 0.6, y: 0.6, k: 0.4 },
  gcr: 0.3,
  regularization: 0.01,
  exposure: 0.9,
  dither: true,
  order: ['y', 'm', 'c', 'k'],
  minFeatureMm: 0.4,
  borderMm: 2,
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

/** One file inside a ZIP archive. */
export interface ArchiveEntry {
  name: string;
  data: Uint8Array;
}

/** Printer + filament settings that drive mapping and resolution defaults. */
export const PrintProfileSchema = z.object({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(80),
  /** Filament transmission distance (thickness passing 1% of the light). */
  tdMm: z.number().min(0.1).max(50),
  nozzleMm: z.number().min(0.1).max(1.2),
  layerHeightMm: z.number().min(0.04).max(0.6),
});
export type PrintProfile = z.infer<typeof PrintProfileSchema>;
export const PrintProfileListSchema = z.array(PrintProfileSchema).max(200);

/**
 * Starting points only: transmission distance varies by brand and colour, so
 * a measured value should replace these.
 */
export const BUILTIN_PROFILES: readonly PrintProfile[] = [
  {
    id: 'builtin:white-pla-04',
    name: 'White PLA · 0.4 mm nozzle',
    tdMm: 3,
    nozzleMm: 0.4,
    layerHeightMm: 0.12,
  },
  {
    id: 'builtin:white-pla-02',
    name: 'White PLA · 0.2 mm nozzle (fine)',
    tdMm: 3,
    nozzleMm: 0.2,
    layerHeightMm: 0.08,
  },
  {
    id: 'builtin:natural-pla-04',
    name: 'Natural PLA · 0.4 mm nozzle',
    tdMm: 5,
    nozzleMm: 0.4,
    layerHeightMm: 0.12,
  },
  {
    id: 'builtin:white-petg-04',
    name: 'White PETG · 0.4 mm nozzle',
    tdMm: 4,
    nozzleMm: 0.4,
    layerHeightMm: 0.12,
  },
];

export const PrinterSettingsSchema = PrintProfileSchema.pick({
  nozzleMm: true,
  layerHeightMm: true,
});
export type PrinterSettings = z.infer<typeof PrinterSettingsSchema>;

export const PROJECT_FORMAT = 'layerluminificator-project';
export const PROJECT_VERSION = 1;
/** Name of the JSON document inside a `.llproj` archive. */
export const PROJECT_DOCUMENT = 'project.json';

/** `project.json` inside a `.llproj` archive (ZIP with the original picture). */
export const ProjectFileSchema = z.object({
  format: z.literal(PROJECT_FORMAT),
  version: z.literal(PROJECT_VERSION),
  savedAt: z.string(),
  params: LithophaneParamsSchema,
  autoHeight: z.boolean(),
  printer: PrinterSettingsSchema,
  /** The profile in use when saved, so the project opens the same elsewhere. */
  profile: PrintProfileSchema.nullable(),
  light: z.object({
    cct: z.number().min(1000).max(10000),
    intensity: z.number().min(0).max(10),
  }),
  /** Archive path of the original picture; `null` means the built-in sample. */
  image: z.object({ name: z.string().min(1).max(255), path: z.string().min(1) }).nullable(),
  /** Studio mode when saved; absent in projects from before chromaphanes. */
  mode: z.enum(['mono', 'chroma']).default('mono'),
  /** Chromaphane settings (used when `mode` is `chroma`). */
  chroma: ChromaParamsSchema.default(DEFAULT_CHROMA),
});
export type ProjectFile = z.infer<typeof ProjectFileSchema>;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Validates a parsed `project.json`, upgrading older versions. Parameters
 * missing from older files take their defaults, so new settings never break
 * existing projects.
 */
export function migrateProject(raw: unknown): ProjectFile {
  if (!isObject(raw) || raw.format !== PROJECT_FORMAT) {
    throw new Error('This file is not a LayerLuminificator project.');
  }
  const version = raw.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw new Error('The project file has no valid version.');
  }
  if (version > PROJECT_VERSION) {
    throw new Error('This project was saved by a newer version of LayerLuminificator.');
  }
  const params: Record<string, unknown> = { ...DEFAULT_LITHOPHANE };
  if (isObject(raw.params)) {
    for (const [k, v] of Object.entries(raw.params)) {
      const base = (DEFAULT_LITHOPHANE as Record<string, unknown>)[k];
      // Discriminated unions are replaced whole; other groups merge one level deep.
      params[k] = isObject(base) && isObject(v) && !('kind' in base) ? { ...base, ...v } : v;
    }
  }
  const result = ProjectFileSchema.safeParse({ ...raw, params });
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `The project file is damaged (${issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid'}).`,
    );
  }
  return result.data;
}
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
  /** sRGB RGBA working copy (smaller cap) for chromaphanes; `null` off the decode path. */
  rgba: { width: number; height: number; data: Uint8Array } | null;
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

/** Printable accessory built next to the lithophane (spider, housing, cover). */
export interface PartPayload {
  name: string;
  mesh: MeshPayload;
  validation: ValidationReport | null;
}

/** One object of a multi-part export, in shared bed coordinates. */
export interface ExportPart {
  name: string;
  positions: Float32Array;
  indices: Uint32Array;
}

/** Slicer flavour for multi-material 3MF vendor metadata. */
export type SlicerVendor = 'generic' | 'bambu' | 'prusa';

/** One filament body of a chromaphane, in shared coordinates. */
export interface ChromaBody {
  /** Filament key: `cyan`, `magenta`, `yellow`, `black`, `white`. */
  name: string;
  /** Display colour `#rrggbb`. */
  color: string;
  positions: Float32Array;
  indices: Uint32Array;
  validation: ValidationReport | null;
}

export interface ChromaResult {
  /** Picture grid in pixels, without the frame. */
  grid: { width: number; height: number };
  bodies: ChromaBody[];
  /** Final per-pixel layer counts after cleanup, planar C,M,Y,K, row 0 = top of picture. */
  layers: Uint8Array;
  whiteLayers: number;
  timings: { imageMs: number; solveMs: number; meshMs: number };
}

/** One object of a multi-material export (keeps shared coordinates). */
export interface ColoredPart {
  name: string;
  color: string;
  positions: Float32Array;
  indices: Uint32Array;
}

export interface LithophaneResult {
  mesh: MeshPayload;
  /** Accessory parts, already placed beside the lithophane on the bed. */
  parts: PartPayload[];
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
  packArchive(entries: ArchiveEntry[]): Promise<Uint8Array>;
  unpackArchive(bytes: Uint8Array): Promise<ArchiveEntry[]>;
  /** One 3MF object per part. */
  write3mfParts(parts: ExportPart[], title: string): Promise<Uint8Array>;
  /** ZIP with one binary STL per part plus `print-notes.md`. */
  writeStlZip(parts: ExportPart[], notes: string): Promise<Uint8Array>;
  buildChroma(
    rgba: Uint8Array,
    width: number,
    height: number,
    params: ChromaParams,
    options?: BuildOptions,
  ): Promise<ChromaResult>;
  /** Bodies from explicit layer counts (calibration step-wedge). Planar C,M,Y,K, row 0 = top. */
  buildChromaLattice(
    layers: Uint8Array,
    gridWidth: number,
    gridHeight: number,
    params: ChromaParams,
  ): Promise<ChromaResult>;
  /** Predicted linear-RGB transmission per sample; `layers` is c,m,y,k interleaved. */
  chromaTransmission(params: ChromaParams, layers: Uint8Array): Promise<Float32Array>;
  /** Multi-material 3MF: one object per filament body, vendor slot metadata. */
  writeChroma3mf(
    bodies: ColoredPart[],
    title: string,
    vendor: SlicerVendor,
    files?: ArchiveEntry[],
  ): Promise<Uint8Array>;
  manifoldSpike(): Promise<ManifoldSpikeResult>;
}
