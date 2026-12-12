/**
 * Single-extruder "swap mode" (HueForge-style): one grey relief whose colour
 * bands are global z-ranges, so a manual filament change at a layer height
 * swaps the colour everywhere at once. True per-pixel colour needs the
 * multi-material export; this mode approximates it.
 */
export interface SwapPlan {
  /** Colour-band boundaries from the bed, length 5 (0 … maxTop). */
  boundaries: [number, number, number, number, number];
  /** Per-pixel total colour thickness (mm), row 0 = top of the picture. */
  tops: Float32Array;
}

type Vec3 = [number, number, number];

/** Projects the CMYK optical depths onto printable, global layer bands. */
export function solveSwap(
  layers: Uint8Array,
  alpha: Record<'c' | 'm' | 'y' | 'k', Vec3>,
  order: readonly ('c' | 'm' | 'y' | 'k')[],
  maxMm: Record<'c' | 'm' | 'y' | 'k', number>,
  h: number,
): SwapPlan {
  const n = layers.length / 4;
  const bands = order.map((key) => {
    const [r, g, b] = alpha[key];
    return { r: r * h, g: g * h, b: b * h, count: Math.floor(maxMm[key] / h + 1e-9) };
  });
  const boundaries: SwapPlan['boundaries'] = [0, 0, 0, 0, 0];
  let end = 0;
  bands.forEach(({ count }, i) => {
    end += count;
    boundaries[i + 1] = end * h;
  });

  const tops = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const c = layers[i]!,
      m = layers[n + i]!,
      y = layers[2 * n + i]!,
      k = layers[3 * n + i]!;
    let dr = h * (c * alpha.c[0] + m * alpha.m[0] + y * alpha.y[0] + k * alpha.k[0]);
    let dg = h * (c * alpha.c[1] + m * alpha.m[1] + y * alpha.y[1] + k * alpha.k[1]);
    let db = h * (c * alpha.c[2] + m * alpha.m[2] + y * alpha.y[2] + k * alpha.k[2]);
    let best = dr * dr + dg * dg + db * db;
    let z = 0;
    for (const { r, g, b, count } of bands) {
      const norm = r * r + g * g + b * b;
      const t =
        norm === 0
          ? 0
          : Math.max(0, Math.min(count, Math.round((dr * r + dg * g + db * b) / norm)));
      const e = (dr - t * r) ** 2 + (dg - t * g) ** 2 + (db - t * b) ** 2;
      if (e < best) {
        best = e;
        tops[i] = (z + t) * h;
      }
      z += count;
      dr -= count * r;
      dg -= count * g;
      db -= count * b;
    }
  }
  return { boundaries, tops };
}

/**
 * Closed heightfield: flat white-backed bottom (z = 0) and the relief top at
 * `whiteMm + tops`. Row 0 of `tops` is the top of the picture (+Y).
 */
export function heightfieldMesh(
  tops: Float32Array,
  gw: number,
  gh: number,
  widthMm: number,
  heightMm: number,
  whiteMm: number,
): { positions: Float32Array; indices: Uint32Array } {
  const n = gw * gh;
  const positions = new Float32Array(2 * n * 3);
  const x0 = -widthMm / 2;
  const y0 = -heightMm / 2;
  for (let j = 0; j < gh; j++)
    for (let i = 0; i < gw; i++) {
      const k = j * gw + i;
      positions[k * 3] = x0 + (i * widthMm) / (gw - 1);
      positions[k * 3 + 1] = y0 + ((gh - 1 - j) * heightMm) / (gh - 1);
      positions[k * 3 + 2] = 0;
      positions[(n + k) * 3] = positions[k * 3]!;
      positions[(n + k) * 3 + 1] = positions[k * 3 + 1]!;
      positions[(n + k) * 3 + 2] = whiteMm + tops[k]!;
    }
  const quads = (gw - 1) * (gh - 1) * 2 + 2 * (gw - 1 + gh - 1);
  const indices = new Uint32Array(quads * 6);
  let q = 0;
  const tri = (a: number, b: number, c: number) => {
    indices[q++] = a;
    indices[q++] = c;
    indices[q++] = b;
  };
  for (let j = 0; j < gh - 1; j++)
    for (let i = 0; i < gw - 1; i++) {
      const a = j * gw + i;
      const b = a + 1;
      const c = a + gw;
      const d = c + 1;
      // Bottom faces down (-Z), top faces up (+Z).
      tri(a, c, b);
      tri(b, c, d);
      tri(n + a, n + b, n + c);
      tri(n + b, n + d, n + c);
    }
  for (let i = 0; i < gw - 1; i++) {
    // Top edge (row 0, +Y) and bottom edge (last row, -Y).
    tri(i, i + 1, n + i);
    tri(i + 1, n + i + 1, n + i);
    const a = (gh - 1) * gw + i;
    tri(a, n + a, a + 1);
    tri(a + 1, n + a, n + a + 1);
  }
  for (let j = 0; j < gh - 1; j++) {
    const a = j * gw;
    tri(a, n + a, a + gw);
    tri(a + gw, n + a, n + a + gw);
    const b = j * gw + gw - 1;
    tri(b, b + gw, n + b);
    tri(b + gw, n + b + gw, n + b);
  }
  return { positions, indices };
}

/** Markdown schedule for manual filament swaps. */
export function swapSchedule(
  order: string[],
  names: string[],
  whiteName: string,
  whiteMm: number,
  bounds: readonly number[],
  layerHeightMm: number,
  top: number,
): string {
  const layer = (z: number) => Math.round(z / layerHeightMm);
  const lines = [
    '# Filament swap schedule (single extruder)',
    '',
    `Print with the flat white backing on the bed. Set both first and regular layer heights to ${layerHeightMm} mm.`,
    'After printing, face the relief toward you and the white backing toward the light. Colours blend only',
    'across layers, not within one: this is an approximation of the multi-material print.',
    '',
    `- Start with **${whiteName}** (backing) for the first ${layer(whiteMm)} layers.`,
  ];
  for (const { band: f, afterLayer } of swapTransitions(whiteMm, bounds, layerHeightMm, top)) {
    const z = afterLayer * layerHeightMm;
    lines.push(
      `- After layer ${layer(z)} (z = ${z.toFixed(2)} mm), swap to **${names[f]!}** (${order[f]!.toUpperCase()}) before printing the next layer.`,
    );
  }
  lines.push('', `Total height: ${(whiteMm + top).toFixed(2)} mm.`);
  return lines.join('\n');
}

function swapTransitions(whiteMm: number, bounds: readonly number[], h: number, top: number) {
  const transitions: { band: number; afterLayer: number }[] = [];
  for (let band = 0; band < 4; band++) {
    const start = bounds[band]!;
    if (Math.round(start / h) >= Math.round(top / h) || start === bounds[band + 1]) continue;
    transitions.push({ band, afterLayer: Math.round((whiteMm + start) / h) });
  }
  return transitions;
}

export const PRUSA_SWAP_PATH = 'Metadata/Prusa_Slicer_custom_gcode_per_print_z.xml';

export function prusaSwapXml(
  colors: readonly string[],
  whiteMm: number,
  bounds: readonly number[],
  h: number,
  top: number,
): string {
  // PrusaSlicer 2.9.4 stores print_z at the first layer printed in the new colour.
  const changes = swapTransitions(whiteMm, bounds, h, top).map(({ band, afterLayer }) => {
    const color = colors[band];
    if (!color || !/^#[0-9a-f]{6}$/i.test(color)) throw new Error('Invalid swap colour');
    const z = ((afterLayer + 1) * h).toFixed(6);
    return `  <code print_z="${z}" type="0" extruder="1" color="${color}" extra="" gcode="M600"/>`;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<custom_gcodes_per_print_z bed_idx="0">',
    ...changes,
    '  <mode value="SingleExtruder"/>',
    '</custom_gcodes_per_print_z>',
    '',
  ].join('\n');
}
