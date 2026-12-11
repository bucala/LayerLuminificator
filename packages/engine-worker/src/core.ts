import {
  type ArchiveEntry,
  type ChromaBody,
  ChromaParamsSchema,
  type ChromaParams,
  type ChromaResult,
  type ColoredPart,
  type ExportPart,
  LithophaneParamsSchema,
  type SlicerVendor,
  ValidationReportSchema,
  type BuildOptions,
  type LithophaneParams,
  type LithophaneResult,
  type LumaImageData,
  type PreparedImage,
  type ValidationReport,
} from '@ll/schemas';
import type * as Wasm from '@ll/engine-wasm';

/** The subset of the generated bindings the engine uses (lets tests inject the module). */
export type WasmBindings = Pick<
  typeof Wasm,
  | 'engineVersion'
  | 'luminanceFromRgba'
  | 'downscaleLuminance'
  | 'demoImage'
  | 'buildLithophane'
  | 'writeStl'
  | 'write3mf'
  | 'validateMesh'
  | 'ArchiveWriter'
  | 'readArchive'
  | 'ThreeMfBuilder'
  | 'buildChromaphane'
  | 'buildChromaLattice'
  | 'chromaTransmission'
>;

export interface EngineCore {
  version(): string;
  imageFromRgba(rgba: Uint8Array, width: number, height: number): LumaImageData;
  downscale(image: LumaImageData, maxSide: number): LumaImageData;
  demoImage(width: number, height: number, previewSide: number): PreparedImage;
  /** Builds preview + working copies from a decoded image. */
  prepare(
    image: LumaImageData,
    sourceWidth: number,
    sourceHeight: number,
    previewSide: number,
  ): PreparedImage;
  buildLithophane(
    image: LumaImageData,
    params: LithophaneParams,
    options?: BuildOptions,
  ): LithophaneResult;
  writeStl(positions: Float32Array, indices: Uint32Array, header: string): Uint8Array;
  write3mf(positions: Float32Array, indices: Uint32Array, title: string): Uint8Array;
  validate(positions: Float32Array, indices: Uint32Array): ValidationReport;
  packArchive(entries: ArchiveEntry[]): Uint8Array;
  unpackArchive(bytes: Uint8Array): ArchiveEntry[];
  write3mfParts(parts: ExportPart[], title: string): Uint8Array;
  writeStlZip(parts: ExportPart[], notes: string): Uint8Array;
  buildChroma(
    rgba: Uint8Array,
    width: number,
    height: number,
    params: ChromaParams,
    options?: BuildOptions,
  ): ChromaResult;
  buildChromaLattice(
    layers: Uint8Array,
    gridWidth: number,
    gridHeight: number,
    params: ChromaParams,
  ): ChromaResult;
  chromaTransmission(params: ChromaParams, layers: Uint8Array): Float32Array;
  writeChroma3mf(
    bodies: ColoredPart[],
    title: string,
    vendor: SlicerVendor,
    files?: ArchiveEntry[],
  ): Uint8Array;
}

/**
 * Parameters as the Rust generator sees them. A light box's picture is an
 * upright flat panel without stand or holes (the housing holds it); the
 * accessories are built separately.
 */
export function engineParams(p: LithophaneParams): LithophaneParams {
  if (p.shape.kind !== 'lightBox') return p;
  return {
    ...p,
    shape: { kind: 'flat', orientation: 'upright' },
    outline: { kind: 'rect' },
    holes: { ...p.holes, count: 0 },
    base: { ...p.base, heightMm: 0 },
  };
}

/** Alpha as `a · 65535`, or `undefined` when every pixel is opaque. */
export function alphaFromRgba(rgba: Uint8Array): Uint16Array | undefined {
  let opaque = true;
  for (let i = 3; i < rgba.length; i += 4) {
    if (rgba[i] !== 255) {
      opaque = false;
      break;
    }
  }
  if (opaque) return undefined;
  const alpha = new Uint16Array(rgba.length / 4);
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3]! * 257;
  return alpha;
}

function takeLuma(buffer: Wasm.LumaBuffer): LumaImageData {
  try {
    return { width: buffer.width, height: buffer.height, data: buffer.takeData() };
  } finally {
    buffer.free();
  }
}

/**
 * Environment-agnostic engine facade. The browser worker and the Node CLI
 * (`tools/llgen`) both wrap this, so golden tests exercise production code.
 */
export function createEngineCore(ll: WasmBindings): EngineCore {
  const validate = (positions: Float32Array, indices: Uint32Array) =>
    ValidationReportSchema.parse(ll.validateMesh(positions, indices));

  const downscale = (image: LumaImageData, maxSide: number): LumaImageData => {
    const out = takeLuma(ll.downscaleLuminance(image.data, image.width, image.height, maxSide));
    if (image.alpha) {
      out.alpha = takeLuma(
        ll.downscaleLuminance(image.alpha, image.width, image.height, maxSide),
      ).data;
    }
    return out;
  };

  const prepare = (
    image: LumaImageData,
    sourceWidth: number,
    sourceHeight: number,
    previewSide: number,
  ): PreparedImage => ({
    full: image,
    preview: downscale(image, previewSide),
    sourceWidth,
    sourceHeight,
    rgba: null,
  });

  const packArchive = (entries: ArchiveEntry[]): Uint8Array => {
    const writer = new ll.ArchiveWriter();
    try {
      for (const e of entries) writer.add(e.name, e.data);
      return writer.finish();
    } finally {
      writer.free();
    }
  };

  const collectChroma = (
    build: ReturnType<WasmBindings['buildChromaphane']>,
    validateBodies: boolean,
  ): ChromaResult => {
    const t0 = performance.now();
    try {
      const bodies: ChromaBody[] = Array.from({ length: build.bodyCount }, (_, i) => {
        const positions = build.takeBodyPositions(i);
        const indices = build.takeBodyIndices(i);
        return {
          name: build.bodyName(i) ?? `body-${i}`,
          color: build.bodyColor(i) ?? '#cccccc',
          positions,
          indices,
          validation: validateBodies ? validate(positions, indices) : null,
        };
      });
      return {
        grid: { width: build.gridWidth, height: build.gridHeight },
        bodies,
        layers: build.takeLayers(),
        whiteLayers: build.whiteLayers,
        timings: {
          imageMs: build.imageMs,
          solveMs: build.solveMs,
          meshMs: build.meshMs + (performance.now() - t0),
        },
      };
    } finally {
      build.free();
    }
  };

  return {
    version: () => ll.engineVersion(),
    validate,
    downscale,
    prepare,
    imageFromRgba(rgba, width, height) {
      const image: LumaImageData = {
        width,
        height,
        data: ll.luminanceFromRgba(rgba, width, height),
      };
      const alpha = alphaFromRgba(rgba);
      if (alpha) image.alpha = alpha;
      return image;
    },
    demoImage(width, height, previewSide) {
      return prepare(takeLuma(ll.demoImage(width, height)), width, height, previewSide);
    },
    buildLithophane(image, params, options = {}) {
      const p = LithophaneParamsSchema.parse(params);
      const build = ll.buildLithophane(
        image.data,
        image.width,
        image.height,
        engineParams(p),
        image.alpha,
      );
      const t0 = performance.now();
      let result: Omit<LithophaneResult, 'validation' | 'timings' | 'parts'>;
      let imageMs: number;
      let meshMs: number;
      try {
        imageMs = build.imageMs;
        meshMs = build.meshMs;
        result = {
          triangleCount: build.triangleCount(),
          grid: { width: build.gridWidth, height: build.gridHeight, pitch: p.pitch },
          processed: {
            width: build.processedWidth,
            height: build.processedHeight,
            data: build.takeProcessed(),
          },
          mesh: {
            positions: build.takePositions(),
            indices: build.takeIndices(),
            thickness: build.takeThickness(),
          },
        };
      } finally {
        build.free();
      }
      const t1 = performance.now();
      const validation = options.validate
        ? validate(result.mesh.positions, result.mesh.indices)
        : null;
      const t2 = performance.now();
      return {
        ...result,
        parts: [],
        validation,
        timings: { imageMs, meshMs, copyMs: t1 - t0, validateMs: t2 - t1 },
      };
    },
    writeStl: (positions, indices, header) => ll.writeStl(positions, indices, header),
    write3mf: (positions, indices, title) => ll.write3mf(positions, indices, title),
    packArchive,
    write3mfParts(parts, title) {
      const builder = new ll.ThreeMfBuilder();
      try {
        for (const p of parts) builder.add(p.name, p.positions, p.indices);
        return builder.finish(title);
      } finally {
        builder.free();
      }
    },
    writeStlZip(parts, notes) {
      const used = new Set<string>();
      const entries: ArchiveEntry[] = parts.map((p, i) => {
        const base = p.name.replace(/[^\w.-]+/g, '-') || `part-${i + 1}`;
        let name = `${base}.stl`;
        for (let n = 2; used.has(name); n++) name = `${base}-${n}.stl`;
        used.add(name);
        return { name, data: ll.writeStl(p.positions, p.indices, `LayerLuminificator ${p.name}`) };
      });
      entries.push({ name: 'print-notes.md', data: new TextEncoder().encode(notes) });
      return packArchive(entries);
    },
    buildChroma(rgba, width, height, params, options = {}) {
      const p = ChromaParamsSchema.parse(params);
      return collectChroma(ll.buildChromaphane(rgba, width, height, p), options.validate ?? false);
    },
    buildChromaLattice(layers, gridWidth, gridHeight, params) {
      const p = ChromaParamsSchema.parse(params);
      return collectChroma(ll.buildChromaLattice(layers, gridWidth, gridHeight, p), false);
    },
    chromaTransmission(params, layers) {
      const p = ChromaParamsSchema.parse(params);
      return ll.chromaTransmission(p, layers);
    },
    writeChroma3mf(bodies, title, vendor, files = []) {
      const builder = new ll.ThreeMfBuilder();
      try {
        for (const b of bodies) builder.addColored(b.name, b.color, b.positions, b.indices);
        for (const f of files) builder.addFile(f.name, f.data);
        return builder.finishVendor(title, vendor);
      } finally {
        builder.free();
      }
    },
    unpackArchive(bytes) {
      const reader = ll.readArchive(bytes);
      try {
        return Array.from({ length: reader.length }, (_, i) => ({
          name: reader.name(i) ?? '',
          data: reader.take(i) ?? new Uint8Array(),
        }));
      } finally {
        reader.free();
      }
    },
  };
}

// Minimal module using a v128 instruction; validates only where WASM SIMD is supported.
const SIMD_PROBE = new Uint8Array([
  0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15,
  253, 98, 11,
]);

export function detectWasmSimd(): boolean {
  try {
    return WebAssembly.validate(SIMD_PROBE);
  } catch {
    return false;
  }
}
