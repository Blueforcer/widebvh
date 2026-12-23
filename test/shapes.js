/** Small reproducible geometry for tests, no files needed. */
export function random(seed) { return () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

/** Triangles of any size anywhere in a cube. */
export function soup(count, size = 1, edge = 0.05, seed = 1) {
  const r = random(seed), positions = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) { const c = [r(), r(), r()], e = edge * (r() < 0.05 ? 10 : 1); for (let k = 0; k < 9; k++) positions[i * 9 + k] = (c[k % 3] + (r() - 0.5) * e) * size; }
  return { positions };
}

/** Closed sphere with waves, indexed. Every ray from the inside hits it. `phase` moves the waves, for refitting. */
export function sphere(rings, phase = 0, waves = 0.2) {
  const segments = rings * 2, positions = [], indices = [];
  for (let i = 0; i <= rings; i++) for (let j = 0; j < segments; j++) { const a = i / rings * Math.PI, b = j / segments * 2 * Math.PI, r = 1 + waves * Math.sin(5 * a + phase) * Math.sin(4 * b + phase) * Math.sin(a); positions.push(r * Math.sin(a) * Math.cos(b), r * Math.cos(a), r * Math.sin(a) * Math.sin(b)); }
  const at = (i, j) => i === 0 ? 0 : i === rings ? rings * segments : i * segments + j % segments;
  for (let i = 0; i < rings; i++) for (let j = 0; j < segments; j++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); if (i < rings - 1) indices.push(a, b, c); if (i) indices.push(a, c, d); }
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Flat grid of squares: many boxes without thickness, many equal centres on one axis. */
export function plane(n) {
  const positions = []; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) positions.push(i, 0, j, i + 1, 0, j, i + 1, 0, j + 1, i, 0, j, i + 1, 0, j + 1, i, 0, j + 1);
  return { positions: Float32Array.from(positions) };
}

/** Column-major matrix: random rotation, scale (possibly mirrored) and position. */
export function matrix(r, spread) {
  const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5], l = Math.hypot(...q), [x, y, z, w] = q.map(v => v / l), s = [0, 1, 2].map(() => (0.3 + r()) * (r() < 0.2 ? -1 : 1));
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, (r() - 0.5) * spread, (r() - 0.5) * spread, (r() - 0.5) * spread, 1];
}
