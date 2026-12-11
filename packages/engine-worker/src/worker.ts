/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import init, * as ll from '@ll/engine-wasm';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import type { EngineApi, LithophaneResult, PreparedImage } from '@ll/schemas';
import { createEngineCore, detectWasmSimd } from './core';
import { boundsOf, buildAccessories, needsAccessories } from './accessories';
import { loadOnce, runManifoldSpike } from './manifold';

const ready = init().then(() => createEngineCore(ll));

const loadManifold = async () => {
  const { default: Module } = await import('manifold-3d');
  return Module({ locateFile: () => manifoldWasmUrl });
};

const transferImage = (img: PreparedImage) =>
  Comlink.transfer(
    img,
    [img.full, img.preview].flatMap((l) =>
      l.alpha ? [l.data.buffer, l.alpha.buffer] : [l.data.buffer],
    ),
  );

const transferResult = (r: LithophaneResult) =>
  Comlink.transfer(r, [
    ...[r.mesh, ...r.parts.map((p) => p.mesh)].flatMap((m) => [
      m.positions.buffer,
      m.indices.buffer,
      m.thickness.buffer,
    ]),
    r.processed.data.buffer,
  ]);

async function decode(bytes: Uint8Array, maxSide: number) {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  let bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const { width: sourceWidth, height: sourceHeight } = bitmap;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight));
  if (scale < 1) {
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(sourceWidth * scale)),
      resizeHeight: Math.max(1, Math.round(sourceHeight * scale)),
      resizeQuality: 'high',
    });
    bitmap.close();
    bitmap = resized;
  }
  const { width, height } = bitmap;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D canvas is not available in this worker');
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  const rgba = ctx.getImageData(0, 0, width, height).data;
  return {
    sourceWidth,
    sourceHeight,
    width,
    height,
    rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
  };
}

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
  async prepareImage(bytes, maxSide, previewSide) {
    const engine = await ready;
    const d = await decode(bytes, maxSide);
    const full = engine.imageFromRgba(d.rgba, d.width, d.height);
    return transferImage(engine.prepare(full, d.sourceWidth, d.sourceHeight, previewSide));
  },
  async demoImage(width, height, previewSide) {
    const engine = await ready;
    return transferImage(engine.demoImage(width, height, previewSide));
  },
  async buildLithophane(image, params, options) {
    const engine = await ready;
    const result = engine.buildLithophane(image, params, options);
    if (needsAccessories(params)) {
      const wasm = await loadOnce(loadManifold);
      result.parts = buildAccessories(
        wasm,
        engine,
        params,
        boundsOf(result.mesh.positions),
        options?.validate ?? false,
      );
    }
    return transferResult(result);
  },
  async writeStl(positions, indices, header) {
    const engine = await ready;
    const bytes = engine.writeStl(positions, indices, header);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async write3mf(positions, indices, title) {
    const engine = await ready;
    const bytes = engine.write3mf(positions, indices, title);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async packArchive(entries) {
    const engine = await ready;
    const bytes = engine.packArchive(entries);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async unpackArchive(bytes) {
    const engine = await ready;
    const entries = engine.unpackArchive(bytes);
    return Comlink.transfer(
      entries,
      entries.map((e) => e.data.buffer),
    );
  },
  async write3mfParts(parts, title) {
    const engine = await ready;
    const bytes = engine.write3mfParts(parts, title);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async writeStlZip(parts, notes) {
    const engine = await ready;
    const bytes = engine.writeStlZip(parts, notes);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async manifoldSpike() {
    return runManifoldSpike(await ready, loadManifold);
  },
};

Comlink.expose(api);
