import { expect, it } from 'vitest';
import {
  fitAbsorption,
  sampleWedgePhoto,
  WEDGE_STEPS,
  wedgeLayout,
  wedgeOverlay,
} from './calibration';

it('recovers known RGB absorption from a photographed wedge with a non-uniform scale', () => {
  const layout = wedgeLayout(1);
  const width = layout.gridWidth * 7;
  const height = layout.gridHeight * 2;
  const rect = { x0: 0, y0: 0, x1: width, y1: height };
  const rgba = new Uint8ClampedArray(width * height * 4);
  rgba.fill(255);
  const expected = [0.5, 1.2, 2.1];
  const layerHeight = 0.08;
  for (const [i, [x0, y0, w, h]] of wedgeOverlay(rect, layout).patches.entries()) {
    const step = WEDGE_STEPS[i % WEDGE_STEPS.length]!;
    const rgb = expected.map(
      (a) => 255 * (1.055 * Math.exp((-a * step * layerHeight) / 2.4) - 0.055),
    );
    for (let y = y0; y < y0 + h; y++)
      for (let x = x0; x < x0 + w; x++) rgba.set(rgb, (y * width + x) * 4);
  }
  for (const fit of fitAbsorption(
    sampleWedgePhoto(rgba, width, height, rect, layout),
    layerHeight,
  )) {
    fit.alpha.forEach((a, c) => expect(a).toBeCloseTo(expected[c]!, 2));
    expect(fit.rms).toBeLessThan(0.02);
  }
});
