import { describe, expect, it } from 'vitest';
import { viewportTier, VIEWPORT_TRIANGLE_LIMIT as limit } from './viewportTier';

const indexed = (triangles: number) => ({ indices: { length: triangles * 3 } });
const mono = (triangleCount: number, ...parts: number[]) => ({
  result: { triangleCount, parts: parts.map((n) => ({ mesh: indexed(n) })) },
});
const chroma = (...bodies: number[]) => ({ result: { bodies: bodies.map(indexed) } });

describe('viewportTier', () => {
  it('uses full detail at the inclusive limit, without replacing the result', () => {
    const final = mono(limit - 1, 1);
    const chosen = viewportTier(mono(100), final);
    expect(chosen.tier).toBe(final);
    expect(chosen.limited).toBe(false);
  });

  it('includes accessories when deciding whether to show the full model', () => {
    const preview = mono(100);
    const chosen = viewportTier(preview, mono(limit - 1, 1, 1));
    expect(chosen.tier).toBe(preview);
    expect(chosen.limited).toBe(true);
  });

  it('counts all filament bodies and hides the model when neither tier fits', () => {
    const preview = chroma(100);
    const oversized = chroma(limit - 1, 2);
    expect(viewportTier(preview, oversized)).toEqual({ tier: preview, limited: true });
    expect(viewportTier(oversized, oversized)).toEqual({ tier: null, limited: true });
  });

  it('distinguishes an ordinary pending refinement from an oversized preview', () => {
    const preview = mono(100);
    expect(viewportTier(null, null)).toEqual({ tier: null, limited: false });
    expect(viewportTier(preview, null)).toEqual({ tier: preview, limited: false });
    expect(viewportTier(mono(limit + 1), null)).toEqual({ tier: null, limited: true });
  });
});
