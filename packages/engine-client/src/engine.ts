import * as Comlink from 'comlink';
import type {
  ArchiveEntry,
  BuildOptions,
  ChromaParams,
  ChromaResult,
  ColoredPart,
  ExportPart,
  SlicerVendor,
  EngineApi,
  EngineDiagnostics,
  LithophaneParams,
  LithophaneResult,
  LumaImageData,
  ManifoldSpikeResult,
  PreparedImage,
} from '@ll/schemas';
import { WorkerPool } from './pool';

export interface EngineClient {
  readonly poolSize: number;
  diagnostics(): Promise<EngineDiagnostics>;
  prepareImage(bytes: Uint8Array, maxSide: number, previewSide: number): Promise<PreparedImage>;
  demoImage(width: number, height: number, previewSide: number): Promise<PreparedImage>;
  /** The image is copied to the worker; the caller keeps its buffer. */
  buildLithophane(
    image: LumaImageData,
    params: LithophaneParams,
    options?: BuildOptions & { signal?: AbortSignal },
  ): Promise<LithophaneResult>;
  /** Mesh buffers are copied, so the viewport keeps its geometry. */
  writeStl(
    positions: Float32Array,
    indices: Uint32Array,
    header: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  /** Single-object 3MF package; mesh buffers are copied like `writeStl`. */
  write3mf(
    positions: Float32Array,
    indices: Uint32Array,
    title: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  /** ZIP archive of the given files (deflate). */
  packArchive(entries: ArchiveEntry[]): Promise<Uint8Array>;
  unpackArchive(bytes: Uint8Array): Promise<ArchiveEntry[]>;
  write3mfParts(parts: ExportPart[], title: string, signal?: AbortSignal): Promise<Uint8Array>;
  writeStlZip(parts: ExportPart[], notes: string, signal?: AbortSignal): Promise<Uint8Array>;
  /** The RGBA buffer is copied to the worker; the caller keeps it. */
  buildChroma(
    rgba: Uint8Array,
    width: number,
    height: number,
    params: ChromaParams,
    options?: BuildOptions & { signal?: AbortSignal },
  ): Promise<ChromaResult>;
  buildChromaLattice(
    layers: Uint8Array,
    gridWidth: number,
    gridHeight: number,
    params: ChromaParams,
    signal?: AbortSignal,
  ): Promise<ChromaResult>;
  chromaTransmission(
    params: ChromaParams,
    layers: Uint8Array,
    signal?: AbortSignal,
  ): Promise<Float32Array>;
  writeChroma3mf(
    bodies: ColoredPart[],
    title: string,
    vendor: SlicerVendor,
    files?: ArchiveEntry[],
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  manifoldSpike(): Promise<ManifoldSpikeResult>;
  dispose(): void;
}

/**
 * @param createWorker host-specific worker constructor (the bundler decides how
 *   the worker script is emitted, so the host app passes it in).
 */
export function createEngineClient(
  createWorker: () => Worker,
  size = defaultPoolSize(),
): EngineClient {
  const pool = new WorkerPool<Comlink.Remote<EngineApi>>(() => {
    const worker = createWorker();
    const api = Comlink.wrap<EngineApi>(worker);
    return {
      api,
      terminate: () => {
        api[Comlink.releaseProxy]();
        worker.terminate();
      },
    };
  }, size);

  return {
    poolSize: pool.size,
    diagnostics: () => pool.run((api) => api.diagnostics()),
    prepareImage: (bytes, maxSide, previewSide) =>
      pool.run((api) => api.prepareImage(bytes, maxSide, previewSide)),
    demoImage: (width, height, previewSide) =>
      pool.run((api) => api.demoImage(width, height, previewSide)),
    buildLithophane: (image, params, options = {}) =>
      pool.run(
        (api) => api.buildLithophane(image, params, { validate: options.validate ?? false }),
        options.signal,
      ),
    writeStl: (positions, indices, header, signal) =>
      pool.run((api) => api.writeStl(positions, indices, header), signal),
    write3mf: (positions, indices, title, signal) =>
      pool.run((api) => api.write3mf(positions, indices, title), signal),
    packArchive: (entries) => pool.run((api) => api.packArchive(entries)),
    unpackArchive: (bytes) => pool.run((api) => api.unpackArchive(bytes)),
    write3mfParts: (parts, title, signal) =>
      pool.run((api) => api.write3mfParts(parts, title), signal),
    writeStlZip: (parts, notes, signal) => pool.run((api) => api.writeStlZip(parts, notes), signal),
    buildChroma: (rgba, width, height, params, options = {}) =>
      pool.run(
        (api) => api.buildChroma(rgba, width, height, params, { validate: options.validate }),
        options.signal,
      ),
    buildChromaLattice: (layers, gridWidth, gridHeight, params, signal) =>
      pool.run((api) => api.buildChromaLattice(layers, gridWidth, gridHeight, params), signal),
    chromaTransmission: (params, layers, signal) =>
      pool.run((api) => api.chromaTransmission(params, layers), signal),
    writeChroma3mf: (bodies, title, vendor, files, signal) =>
      pool.run((api) => api.writeChroma3mf(bodies, title, vendor, files), signal),
    manifoldSpike: () => pool.run((api) => api.manifoldSpike()),
    dispose: () => pool.terminate(),
  };
}

type DeviceHints = Pick<Navigator, 'userAgent' | 'hardwareConcurrency'> & {
  deviceMemory?: number;
};

export function defaultPoolSize(device: DeviceHints | undefined = globalThis.navigator): number {
  const cores = device?.hardwareConcurrency ?? 2;
  const limit = /Android/i.test(device?.userAgent ?? '')
    ? (device?.deviceMemory ?? 0) >= 8
      ? 2
      : 1
    : 8;
  // Leave one core for the UI thread; cap to bound per-worker WASM memory.
  return Math.max(1, Math.min(cores - 1, limit));
}
