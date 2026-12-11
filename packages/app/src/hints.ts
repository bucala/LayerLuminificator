import type { LithophaneParams } from '@ll/schemas';

export interface SlicerHint {
  label: string;
  value: string;
}

/** PLA density used for filament estimates (g/cm³). */
const PLA_DENSITY = 1.24;

/** Print settings that suit lithophanes; generic across Bambu Studio, OrcaSlicer and PrusaSlicer. */
export function slicerHints(p: LithophaneParams, volumeMm3: number | null): SlicerHint[] {
  const upright = p.shape.kind !== 'flat' || p.shape.orientation === 'upright';
  const ring = p.shape.kind === 'lampshade';
  const walls = Math.max(3, Math.ceil((p.border.thicknessMm ?? p.mapping.tMax) / 0.42) + 1);
  const hints: SlicerHint[] = [
    {
      label: 'Orientation',
      value: ring
        ? 'Keep as exported: standing on its bottom ring'
        : upright
          ? 'Keep as exported: standing upright, picture facing the front'
          : 'Keep as exported: flat on the bed, relief facing up',
    },
    { label: 'Layer height', value: upright ? '0.12 mm (≤ 0.16 mm)' : '0.08–0.12 mm' },
    {
      label: 'Walls and infill',
      value: `100% infill, or ${walls}+ wall loops so the relief prints solid`,
    },
    { label: 'Wall generator', value: 'Arachne (handles thin, varying walls best)' },
    { label: 'Outer wall speed', value: '≤ 40 mm/s; minimum layer time 8 s' },
    {
      label: 'Seam',
      value: ring ? 'Aligned (the seam sits where the picture edges meet)' : 'Aligned or rear',
    },
    { label: 'Supports', value: 'None' },
    { label: 'Filament', value: 'White or natural PLA; matte gives the smoothest glow' },
  ];
  if (p.shape.kind === 'nightLight') {
    hints.push({
      label: 'Clip tab',
      value: `${p.shape.tabWidthMm} × ${p.shape.tabHeightMm} mm; check it against your night light's slot before printing`,
    });
  }
  if (ring) {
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
