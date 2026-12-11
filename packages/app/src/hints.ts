import type { LithophaneParams, PrinterSettings } from '@ll/schemas';

export interface SlicerHint {
  label: string;
  value: string;
}

/** PLA density used for filament estimates (g/cm³). */
const PLA_DENSITY = 1.24;

/** Print settings that suit lithophanes; generic across Bambu Studio, OrcaSlicer and PrusaSlicer. */
export function slicerHints(
  p: LithophaneParams,
  volumeMm3: number | null,
  printer: PrinterSettings = { nozzleMm: 0.4, layerHeightMm: 0.12 },
): SlicerHint[] {
  const upright = p.shape.kind !== 'flat' || p.shape.orientation === 'upright';
  const ring = p.shape.kind === 'lampshade';
  const sphere = p.shape.kind === 'sphere' ? p.shape : null;
  const lineWidth = printer.nozzleMm * 1.05;
  const walls = Math.max(3, Math.ceil((p.border.thicknessMm ?? p.mapping.tMax) / lineWidth) + 1);
  const layer = printer.layerHeightMm;
  const layerLimit = upright ? 0.16 : 0.12;
  const layerHint =
    layer > layerLimit + 1e-9
      ? `${layer.toFixed(2)} mm from your profile; ≤ ${layerLimit} mm shows finer detail`
      : `${layer.toFixed(2)} mm`;
  const hints: SlicerHint[] = [
    {
      label: 'Orientation',
      value: sphere
        ? 'Keep as exported: standing on its bottom opening'
        : ring
          ? 'Keep as exported: standing on its bottom ring'
          : upright
            ? 'Keep as exported: standing upright, picture facing the front'
            : 'Keep as exported: flat on the bed, relief facing up',
    },
    { label: 'Layer height', value: layerHint },
    { label: 'Line width', value: `${lineWidth.toFixed(2)} mm (${printer.nozzleMm} mm nozzle)` },
    {
      label: 'Walls and infill',
      value: `100% infill, or ${walls}+ wall loops so the relief prints solid`,
    },
    { label: 'Wall generator', value: 'Arachne (handles thin, varying walls best)' },
    { label: 'Outer wall speed', value: '≤ 40 mm/s; minimum layer time 8 s' },
    {
      label: 'Seam',
      value:
        ring || sphere
          ? 'Aligned (the seam sits where the picture edges meet, at the back)'
          : 'Aligned or rear',
    },
    {
      label: 'Supports',
      value:
        sphere && sphere.openingDeg < 40
          ? 'Usually none; below a 40° opening the lowest wall overhangs steeply, so watch the first centimetres'
          : 'None',
    },
    { label: 'Filament', value: 'White or natural PLA; matte gives the smoothest glow' },
  ];
  if (p.shape.kind === 'nightLight') {
    hints.push({
      label: 'Clip tab',
      value: `${p.shape.tabWidthMm} × ${p.shape.tabHeightMm} mm; check it against your night light's slot before printing`,
    });
  }
  if (p.shape.kind === 'lightBox') {
    hints.push({
      label: 'Housing',
      value:
        'Any colour, standing on its floor as exported, 15% infill, no supports; slide the picture into the front groove from the top',
    });
    if (p.shape.sides === 5) {
      hints.push({ label: 'Lid', value: 'Flat side down, pegs up; flip it onto the housing' });
    }
    if (p.shape.diffuser) {
      hints.push({
        label: 'Diffuser',
        value: 'White PLA, flat, 100% infill; it slides into the rear groove',
      });
    }
    if (p.shape.ledChannel) {
      hints.push({
        label: 'Lighting',
        value: '10 mm LED strip in the floor channel; the cable leaves through the rear notch',
      });
    }
  }
  if (p.shape.kind === 'lampshade' && p.shape.spider.kind !== 'none') {
    hints.push({
      label: 'Spider',
      value:
        'Print flat, lip up, 100% infill (it carries the lamp); it drops into the top opening, lip down',
    });
  }
  if (sphere && sphere.collar.kind !== 'none') {
    hints.push({
      label: 'Collar',
      value:
        sphere.collar.kind === 'puck'
          ? 'Flange sits over the puck light; measure the puck before printing'
          : 'Flange clamps under the lamp holder ring; hole sizes vary by maker, check yours',
    });
  }
  if (ring || sphere) {
    hints.push({ label: 'Brim', value: 'Optional; the ring stands on its own' });
  } else if (upright && p.base.heightMm <= 0) {
    hints.push({ label: 'Brim', value: '5–8 mm, the print is tall and thin' });
  }
  if (volumeMm3 !== null && volumeMm3 > 0) {
    const grams = (volumeMm3 / 1000) * PLA_DENSITY;
    hints.push({
      label: 'Material',
      value: `${(volumeMm3 / 1000).toFixed(1)} cm³ ≈ ${grams.toFixed(0)} g of PLA at 100% infill`,
    });
  }
  return hints;
}

export function hintsAsText(hints: SlicerHint[]): string {
  return hints.map((h) => `${h.label}: ${h.value}`).join('\n');
}
