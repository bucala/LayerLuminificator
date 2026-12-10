/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import init, * as ll from '@ll/engine-wasm';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import type { EngineApi } from '@ll/schemas';
import { createEngineCore, detectWasmSimd } from './core';
import { runManifoldSpike } from './manifold';

const ready = init().then(() => createEngineCore(ll));

const loadManifold = async () => {
  const { default: Module } = await import('manifold-3d');
  return Module({ locateFile: () => manifoldWasmUrl });
};

const api: EngineApi = {
  async diagnostics() {
    const engine = await ready;
    return {
      engineVersion: engine.version(),
      crossOriginIsolated: self.crossOriginIsolated,
      sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
      hardwareConcurrency: navigator.hardwareConcurrency ?? 1,
      wasmSimd: detectWasmSimd(),
    };
  },
  async buildTestSheet(params, options) {
    const engine = await ready;
    const result = engine.buildTestSheet(params, options);
    const { positions, indices, thickness } = result.mesh;
    return Comlink.transfer(result, [positions.buffer, indices.buffer, thickness.buffer]);
  },
  async manifoldSpike() {
    return runManifoldSpike(await ready, loadManifold);
  },
};

Comlink.expose(api);
