export const VIEWPORT_TRIANGLE_LIMIT = 3_000_000;

type Indexed = { indices: { length: number } };
type CountableTier = {
  result: { triangleCount: number; parts: { mesh: Indexed }[] } | { bodies: Indexed[] };
};

function triangles(tier: CountableTier): number {
  const result = tier.result;
  return 'bodies' in result
    ? result.bodies.reduce((total, body) => total + body.indices.length / 3, 0)
    : result.triangleCount +
        result.parts.reduce((total, part) => total + part.mesh.indices.length / 3, 0);
}

export function viewportTier<T extends CountableTier>(
  preview: T | null,
  final: T | null,
): { tier: T | null; limited: boolean } {
  if (final && triangles(final) <= VIEWPORT_TRIANGLE_LIMIT) {
    return { tier: final, limited: false };
  }
  if (preview && triangles(preview) <= VIEWPORT_TRIANGLE_LIMIT) {
    return { tier: preview, limited: final !== null };
  }
  return { tier: null, limited: preview !== null || final !== null };
}
