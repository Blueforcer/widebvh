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

/** Long thin triangles at every angle, `edge` wide. Next to nothing in their boxes, for the option `split`. */
export function needles(count, seed = 1, edge = 0.004) {
  const r = random(seed), positions = new Float32Array(count * 9);
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) { const a = r(), b = r(); positions[i * 9 + k] = a; positions[i * 9 + 3 + k] = b; positions[i * 9 + 6 + k] = b + (r() - 0.5) * edge; }
  return { positions };
}

/** A closed surface of nothing but such triangles: the sphere pulled long along a diagonal. */
export function spindle(rings, stretch = 40) {
  const g = sphere(rings), p = g.positions; for (let i = 0; i < p.length; i += 3) { const s = (p[i] + p[i + 1] + p[i + 2]) / 3 * stretch; for (let k = 0; k < 3; k++) p[i + k] += s; } return g;
}

/** Large walls with small triangles between them: what halving from the top does badly, for the option `optimize`. */
export function rooms(walls, count, seed = 1) {
  const r = random(seed), p = [];
  for (let i = 0; i < walls; i++) { const c = [r(), r(), r()], u = (i + 1) % 3, v = (i + 2) % 3, e = 0.1 + r() * 0.4; for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) { const q = c.slice(); q[u] += a * e; q[v] += b * e; p.push(...q); } }
  for (let i = 0; i < count; i++) { const c = [r(), r(), r()]; for (let k = 0; k < 9; k++) p.push(c[k % 3] + (r() - 0.5) * 0.02); }
  return { positions: Float32Array.from(p) };
}

/** Column-major matrix: random rotation, scale (possibly mirrored) and position. */
export function matrix(r, spread) {
  const q = [r() - 0.5, r() - 0.5, r() - 0.5, r() - 0.5], l = Math.hypot(...q), [x, y, z, w] = q.map(v => v / l), s = [0, 1, 2].map(() => (0.3 + r()) * (r() < 0.2 ? -1 : 1));
  return [(1 - 2 * (y * y + z * z)) * s[0], 2 * (x * y + z * w) * s[0], 2 * (x * z - y * w) * s[0], 0, 2 * (x * y - z * w) * s[1], (1 - 2 * (x * x + z * z)) * s[1], 2 * (y * z + x * w) * s[1], 0, 2 * (x * z + y * w) * s[2], 2 * (y * z - x * w) * s[2], (1 - 2 * (x * x + y * y)) * s[2], 0, (r() - 0.5) * spread, (r() - 0.5) * spread, (r() - 0.5) * spread, 1];
}
