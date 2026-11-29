/**
 * Deterministic seeded PRNG (Mulberry32) so canvas, grain, and hand-drawn SVG
 * irregularities never depend on Math.random().
 */
export function createPrng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Generates deterministic slight hand-drawn perpendicular offsets along an SVG line
 * segment so workbench props feel sketched in ink rather than sterile geometry.
 */
export function handDrawnLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  seed: number,
  segments = 6,
  amplitude = 0.9
): string {
  const rand = createPrng(seed);
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;

  const pts: string[] = [`M ${x1.toFixed(1)} ${y1.toFixed(1)}`];
  for (let i = 1; i < segments; i++) {
    const t = i / segments;
    const wobble = (rand() - 0.5) * 2 * amplitude;
    const px = x1 + dx * t + nx * wobble;
    const py = y1 + dy * t + ny * wobble;
    pts.push(`L ${px.toFixed(1)} ${py.toFixed(1)}`);
  }
  pts.push(`L ${x2.toFixed(1)} ${y2.toFixed(1)}`);
  return pts.join(" ");
}
