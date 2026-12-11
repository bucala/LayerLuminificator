/// <reference lib="webworker" />
import * as Comlink from 'comlink';
import init, * as ll from '@ll/engine-wasm';
import manifoldWasmUrl from 'manifold-3d/manifold.wasm?url';
import type { ChromaResult, EngineApi, LithophaneResult, PreparedImage } from '@ll/schemas';
import { createEngineCore, detectWasmSimd } from './core';
import { boundsOf, buildAccessories, needsAccessories } from './accessories';
import { loadOnce, runManifoldSpike } from './manifold';

const ready = init().then(() => createEngineCore(ll));

const loadManifold = async () => {
  const { default: Module } = await import('manifold-3d');
  return Module({ locateFile: () => manifoldWasmUrl });
};

const transferChroma = (r: ChromaResult) =>
  Comlink.transfer(r, [
    ...r.bodies.flatMap((b) => [b.positions.buffer, b.indices.buffer]),
    r.layers.buffer,
  ]);

/** Longest side of the RGBA copy kept for chromaphanes. */
const CHROMA_IMAGE_SIDE = 1536;

const transferImage = (img: PreparedImage) =>
  Comlink.transfer(
    img,
    [
      ...[img.full, img.preview].flatMap((l) =>
        l.alpha ? [l.data.buffer, l.alpha.buffer] : [l.data.buffer],
      ),
      ...(img.rgba ? [img.rgba.data.buffer] : []),
    ],
  );

async function decodeRgba(bitmap: ImageBitmap, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  if (scale < 1) {
    const resized = await createImageBitmap(bitmap, {
      resizeWidth: Math.max(1, Math.round(bitmap.width * scale)),
      resizeHeight: Math.max(1, Math.round(bitmap.height * scale)),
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
    width,
    height,
    rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
  };
}

async function decode(bytes: Uint8Array, maxSide: number) {
  const blob = new Blob([bytes as Uint8Array<ArrayBuffer>]);
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const { width: sourceWidth, height: sourceHeight } = bitmap;
  const full = await decodeRgba(bitmap, maxSide);
  const chroma =
    Math.max(full.width, full.height) <= CHROMA_IMAGE_SIDE
      ? full
      : await decodeRgba(
          await createImageBitmap(blob, { imageOrientation: 'from-image' }),
          CHROMA_IMAGE_SIDE,
        );
  return { sourceWidth, sourceHeight, ...full, chroma };
}

/** Colour demo picture: hue sweep modulated by the luminance demo pattern. */
function demoRgba(full: { width: number; height: number; data: Uint16Array }) {
  const scale = Math.min(1, CHROMA_IMAGE_SIDE / Math.max(full.width, full.height));
  const w = Math.max(1, Math.round(full.width * scale));
  const h = Math.max(1, Math.round(full.height * scale));
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(full.height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(full.width - 1, Math.floor(x / scale));
      const l = full.data[sy * full.width + sx]! / 65535;
      const hue = x / w;
      const rgb = hslToRgb(hue, 0.55, 0.12 + 0.76 * l);
      data.set([...rgb, 255], (y * w + x) * 4);
    }
  }
  return { width: w, height: h, data };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}
const transferResult = (r: LithophaneResult) =>
  Comlink.transfer(r, [
    ...[r.mesh, ...r.parts.map((p) => p.mesh)].flatMap((m) => [
      m.positions.buffer,
      m.indices.buffer,
      m.thickness.buffer,
    ]),
    r.processed.data.buffer,
  ]);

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
    const prepared = engine.prepare(full, d.sourceWidth, d.sourceHeight, previewSide);
    prepared.rgba = { width: d.chroma.width, height: d.chroma.height, data: d.chroma.rgba };
    return transferImage(prepared);
  },
  async demoImage(width, height, previewSide) {
    const engine = await ready;
    const prepared = engine.demoImage(width, height, previewSide);
    prepared.rgba = demoRgba(prepared.full);
    return transferImage(prepared);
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
  async buildChroma(rgba, width, height, params, options) {
    const engine = await ready;
    const r = engine.buildChroma(rgba, width, height, params, options);
    return transferChroma(r);
  },
  async buildChromaLattice(layers, gridWidth, gridHeight, params) {
    const engine = await ready;
    return transferChroma(engine.buildChromaLattice(layers, gridWidth, gridHeight, params));
  },
  async chromaTransmission(params, layers) {
    const engine = await ready;
    const t = engine.chromaTransmission(params, layers);
    return Comlink.transfer(t, [t.buffer]);
  },
  async writeChroma3mf(bodies, title, vendor, files) {
    const engine = await ready;
    const bytes = engine.writeChroma3mf(bodies, title, vendor, files);
    return Comlink.transfer(bytes, [bytes.buffer]);
  },
  async manifoldSpike() {
    return runManifoldSpike(await ready, loadManifold);
  },
};

Comlink.expose(api);
