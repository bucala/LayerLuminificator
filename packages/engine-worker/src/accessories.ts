import { FITTING_HOLE_MM, type LithophaneParams, type PartPayload } from '@ll/schemas';
import type { Manifold, ManifoldToplevel } from 'manifold-3d';
import type { EngineCore } from './core';

/** Sliding fit between printed parts. */
export const FIT_CLEARANCE_MM = 0.3;
/** How far the picture panel's edges sit inside the housing grooves. */
export const PANEL_GROOVE_MM = 2;
export const DIFFUSER_MM = 1;
/** Gap between neighbouring parts on the bed. */
const BED_GAP_MM = 10;
const SEGMENTS = 128;

export interface PlanBounds {
  min: [number, number, number];
  max: [number, number, number];
}

export function boundsOf(positions: Float32Array): PlanBounds {
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      const v = positions[i + a]!;
      if (v < min[a]!) min[a] = v;
      if (v > max[a]!) max[a] = v;
    }
  }
  return { min, max };
}

type Shape = LithophaneParams['shape'];
type LightBox = Extract<Shape, { kind: 'lightBox' }>;
type Lampshade = Extract<Shape, { kind: 'lampshade' }>;

export function needsAccessories(p: LithophaneParams): boolean {
  return (
    p.shape.kind === 'lightBox' || (p.shape.kind === 'lampshade' && p.shape.spider.kind !== 'none')
  );
}

/** Thickest point of the picture panel (relief or frame). */
export function panelThickness(p: LithophaneParams): number {
  return Math.max(p.mapping.tMax, p.border.thicknessMm ?? p.mapping.tMax);
}

/** Tracks every Manifold handle so WASM memory is freed even when a step throws. */
class Scope {
  #owned: Manifold[] = [];
  keep<T extends Manifold>(m: T): T {
    this.#owned.push(m);
    return m;
  }
  dispose() {
    for (const m of this.#owned) m.delete();
    this.#owned = [];
  }
}

interface Part {
  name: string;
  solid: Manifold;
}

function lightBoxParts(wasm: ManifoldToplevel, s: Scope, p: LithophaneParams, box: LightBox) {
  const { Manifold } = wasm;
  const c = FIT_CLEARANCE_MM;
  const g = PANEL_GROOVE_MM;
  const w = box.wallMm;
  const t = panelThickness(p);
  const W = p.widthMm;
  const H = p.heightMm;
  const D = box.depthMm;
  const floor = 3;
  const seat = 1.5;
  const lip = 1.6;
  const ao = W / 2 + c + w;
  const zTop = floor - seat + H;
  const slotY0 = lip;
  const slotY1 = slotY0 + t + c;
  const diffY0 = slotY1 + 1.5;
  const diffY1 = diffY0 + DIFFUSER_MM + c;
  const cavityY0 = box.diffuser ? diffY1 : slotY1;
  const post = 8;
  const pegR = 1.5;
  const pegH = 4;
  const pegX = ao - w - post / 2;
  const pegY = D - w - post / 2;
  if (D - w - cavityY0 < post + 12) {
    throw new Error('the light box is too shallow for its panel; increase the depth');
  }

  const cube = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) =>
    s.keep(Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]));
  const above = zTop + 10;

  const cuts: Manifold[] = [
    // Viewing window, open at the top.
    cube(-(W / 2 - g), -1, floor, W / 2 - g, slotY0 + 0.01, above),
    // Panel groove: into both side walls and the floor.
    cube(-(W / 2 + c), slotY0, floor - seat, W / 2 + c, slotY1, above),
  ];
  if (box.diffuser) cuts.push(cube(-(W / 2 + c), diffY0, floor - seat, W / 2 + c, diffY1, above));
  const cavity = s.keep(
    cube(-(ao - w), cavityY0 - 0.01, floor, ao - w, D - w, above)
      .subtract(cube(-(ao - w) - 1, D - w - post, floor - 1, -(ao - w) + post, D, above + 1))
      .subtract(cube(ao - w - post, D - w - post, floor - 1, ao - w + 1, D, above + 1)),
  );
  cuts.push(cavity);
  if (box.ledChannel) {
    const yMid = (cavityY0 + D - w - post) / 2;
    cuts.push(cube(-(ao - w), yMid - 5.5, floor - 1.5, ao - w, yMid + 5.5, floor + 0.01));
    cuts.push(cube(-3, yMid, floor - 1.5, 3, D + 1, floor + 4.5));
  }
  if (box.sides === 5) {
    for (const sx of [-1, 1]) {
      cuts.push(
        s.keep(
          Manifold.cylinder(pegH + 2, pegR + c / 2, pegR + c / 2, 48).translate([
            sx * pegX,
            pegY,
            zTop - pegH - 1,
          ]),
        ),
      );
    }
  }
  const housing = s.keep(cube(-ao, 0, 0, ao, D, zTop).subtract(s.keep(Manifold.union(cuts))));
  const parts: Part[] = [{ name: 'housing', solid: housing }];

  if (box.sides === 5) {
    // Printed plate-down with the pegs up; flipped about Y to fit, so x is mirrored and y kept.
    const plate = cube(-ao, 0, 0, ao, D, 2);
    const pegs = [-1, 1].map((sx) =>
      s.keep(Manifold.cylinder(pegH + 0.01, pegR, pegR, 48).translate([sx * pegX, pegY, 2 - 0.01])),
    );
    parts.push({ name: 'lid', solid: s.keep(Manifold.union([plate, ...pegs])) });
  }
  if (box.diffuser) {
    const dw = W - c;
    const dh = H - 1;
    parts.push({
      name: 'diffuser',
      solid: cube(-dw / 2, 0, 0, dw / 2, dh, DIFFUSER_MM),
    });
  }
  return parts;
}

/** Inner radius of the lampshade's top opening (smallest, so the lip always fits). */
export function shadeTopInnerRadius(p: LithophaneParams, shade: Lampshade): number {
  const r = shade.topDiameterMm / 2;
  return shade.reliefInside ? r - panelThickness(p) : r;
}

function spiderPart(wasm: ManifoldToplevel, s: Scope, p: LithophaneParams, shade: Lampshade) {
  const { Manifold } = wasm;
  const c = FIT_CLEARANCE_MM;
  const rIn = shadeTopInnerRadius(p, shade);
  const rOut = shade.reliefInside ? shade.topDiameterMm / 2 : rIn + panelThickness(p);
  const hole =
    shade.spider.kind === 'e14' || shade.spider.kind === 'e27'
      ? FITTING_HOLE_MM[shade.spider.kind]
      : shade.spider.holeDiameterMm;
  const hubR = hole / 2 + 5;
  const lipR = rIn - c;
  const flangeIn = lipR - 4;
  if (flangeIn - hubR < 5) {
    throw new Error('the lampshade top opening is too small for this lamp fitting');
  }
  const ring = (r0: number, r1: number, z0: number, z1: number) =>
    s.keep(
      s
        .keep(Manifold.cylinder(z1 - z0, r1, r1, SEGMENTS).translate([0, 0, z0]))
        .subtract(
          s.keep(Manifold.cylinder(z1 - z0 + 2, r0, r0, SEGMENTS).translate([0, 0, z0 - 1])),
        ),
    );
  const pieces: Manifold[] = [
    // Flange resting on the top rim.
    ring(flangeIn, rOut, 0, 2),
    // Lip that drops into the opening (points up as printed).
    ring(lipR - 2, lipR, 2 - 0.01, 6),
    ring(hole / 2, hubR, 0, 4),
  ];
  const n = shade.spider.spokes;
  const len = flangeIn - hubR + 2;
  for (let i = 0; i < n; i++) {
    pieces.push(
      s.keep(
        s
          .keep(Manifold.cube([len, 6, 3]).translate([hubR - 1, -3, 0]))
          .rotate([0, 0, (360 * i) / n + 90]),
      ),
    );
  }
  return { name: 'spider', solid: s.keep(Manifold.union(pieces)) };
}

/**
 * Low-poly accessory parts for shapes that need them, laid out in a row to
 * the right of the lithophane on the bed (`bounds`).
 */
export function buildAccessories(
  wasm: ManifoldToplevel,
  engine: EngineCore,
  p: LithophaneParams,
  bounds: PlanBounds,
  validate: boolean,
): PartPayload[] {
  const s = new Scope();
  try {
    let parts: Part[] = [];
    if (p.shape.kind === 'lightBox') parts = lightBoxParts(wasm, s, p, p.shape);
    else if (p.shape.kind === 'lampshade' && p.shape.spider.kind !== 'none') {
      parts = [spiderPart(wasm, s, p, p.shape)];
    }
    const out: PartPayload[] = [];
    let x = bounds.max[0] + BED_GAP_MM;
    const yMid = (bounds.min[1] + bounds.max[1]) / 2;
    for (const part of parts) {
      const b = part.solid.boundingBox();
      const placed = s.keep(
        part.solid.translate([x - b.min[0], yMid - (b.min[1] + b.max[1]) / 2, -b.min[2]]),
      );
      x += b.max[0] - b.min[0] + BED_GAP_MM;
      const status = placed.status();
      if (status !== 'NoError') throw new Error(`the ${part.name} could not be built (${status})`);
      const mesh = placed.getMesh();
      const positions = Float32Array.from(mesh.vertProperties);
      const indices = Uint32Array.from(mesh.triVerts);
      out.push({
        name: part.name,
        mesh: { positions, indices, thickness: new Float32Array(positions.length / 3) },
        validation: validate ? engine.validate(positions, indices) : null,
      });
    }
    return out;
  } finally {
    s.dispose();
  }
}
