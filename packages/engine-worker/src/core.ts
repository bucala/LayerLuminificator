import {
  type ArchiveEntry,
  LithophaneParamsSchema,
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
  });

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
      const build = ll.buildLithophane(image.data, image.width, image.height, p, image.alpha);
      const t0 = performance.now();
      let result: Omit<LithophaneResult, 'validation' | 'timings'>;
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
        validation,
        timings: { imageMs, meshMs, copyMs: t1 - t0, validateMs: t2 - t1 },
      };
    },
    writeStl: (positions, indices, header) => ll.writeStl(positions, indices, header),
    write3mf: (positions, indices, title) => ll.write3mf(positions, indices, title),
    packArchive(entries) {
      const writer = new ll.ArchiveWriter();
      try {
        for (const e of entries) writer.add(e.name, e.data);
        return writer.finish();
      } finally {
        writer.free();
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
