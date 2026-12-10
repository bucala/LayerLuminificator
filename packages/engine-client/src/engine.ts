import * as Comlink from 'comlink';
import type {
  BuildResult,
  EngineApi,
  EngineDiagnostics,
  ManifoldSpikeResult,
  TestSheetParams,
} from '@ll/schemas';
import { WorkerPool } from './pool';

export interface EngineClient {
  readonly poolSize: number;
  diagnostics(): Promise<EngineDiagnostics>;
  buildTestSheet(
    params: TestSheetParams,
    options?: { validate?: boolean; signal?: AbortSignal },
  ): Promise<BuildResult>;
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
    buildTestSheet: (params, options = {}) =>
      pool.run(
        (api) => api.buildTestSheet(params, { validate: options.validate ?? false }),
        options.signal,
      ),
    manifoldSpike: () => pool.run((api) => api.manifoldSpike()),
    dispose: () => pool.terminate(),
  };
}

export function defaultPoolSize(): number {
  const cores = globalThis.navigator?.hardwareConcurrency ?? 2;
  // Leave one core for the UI thread; cap to bound per-worker WASM memory.
  return Math.max(1, Math.min(cores - 1, 8));
}
