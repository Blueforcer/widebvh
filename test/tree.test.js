import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBVH, buildMesh, meshBounds, raycast, refitMesh, traversalWGSL } from '../src/index.js';
import { createNodeWorker } from '../src/node.js';
import { plane, random, soup, sphere } from './shapes.js';

/** Walk the whole tree: every primitive exactly once, every box around everything below it, depth as stated. */
function examine(tree, bounds, count) {
  const { nodes, nodeCount, order, depth } = tree, bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed = new Int8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), floats = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const seen = new Uint8Array(count), visited = new Uint8Array(nodeCount); let deepest = 0, area = 0;
  const visit = (i, level) => {
    assert.equal(visited[i]++, 0, 'node reached twice'); deepest = Math.max(deepest, level); const w = i * 20, b = w * 4, all = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let child = nodes[w + 4];
    for (let s = 0; s < 8; s++) {
      const info = bytes[b + 24 + s]; if (!info) continue; let inside;
      if (bytes[b + 15] >> s & 1) { assert.equal(info, 32 + 24 + s); assert.ok(child > i, 'children stand behind their parent'); inside = visit(child++, level + 1); }
      else { inside = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let j = 0; j < 3; j++) if (info >> 5 + j & 1) { const p = order[nodes[w + 5] + (info & 31) + j]; assert.equal(seen[p]++, 0, 'primitive stored twice'); for (let a = 0; a < 3; a++) { inside[a] = Math.min(inside[a], bounds[p * 6 + a]); inside[a + 3] = Math.max(inside[a + 3], bounds[p * 6 + a + 3]); } } }
      for (let a = 0; a < 3; a++) { const step = 2 ** signed[b + 12 + a], low = floats[w + a] + bytes[b + 32 + a * 8 + s] * step, high = floats[w + a] + bytes[b + 56 + a * 8 + s] * step; assert.ok(low <= inside[a] && high >= inside[a + 3], `box too small: ${low} ${high} for ${inside[a]} ${inside[a + 3]}`); all[a] = Math.min(all[a], inside[a]); all[a + 3] = Math.max(all[a + 3], inside[a + 3]); }
    }
    const e = [0, 1, 2].map(a => all[a + 3] - all[a]); area += e[0] * e[1] + e[1] * e[2] + e[2] * e[0]; return all;
  };
  if (count) visit(0, 1); assert.ok(seen.every(n => n === 1), 'primitive missing'); if (count) { assert.ok(visited.every(n => n === 1), 'node unused'); assert.equal(depth, deepest); } return area;
}

const corner = ({ positions, indices }, t, k) => { const v = (indices ? indices[t * 3 + k] : t * 3 + k) * 3; return [positions[v], positions[v + 1], positions[v + 2]]; };
/** Every triangle, with a test independent of the one in raycast (Moeller and Trumbore). */
function everyTriangle(geometry, count, o, d) {
  let best = null, tMax = Infinity;
  for (let i = 0; i < count; i++) {
    const p = corner(geometry, i, 0), a = corner(geometry, i, 1).map((v, k) => v - p[k]), b = corner(geometry, i, 2).map((v, k) => v - p[k]), h = [d[1] * b[2] - d[2] * b[1], d[2] * b[0] - d[0] * b[2], d[0] * b[1] - d[1] * b[0]], det = a[0] * h[0] + a[1] * h[1] + a[2] * h[2]; if (!det) continue;
    const f = 1 / det, s = o.map((v, k) => v - p[k]), u = (s[0] * h[0] + s[1] * h[1] + s[2] * h[2]) * f; if (!(u >= 0 && u <= 1)) continue; const q = [s[1] * a[2] - s[2] * a[1], s[2] * a[0] - s[0] * a[2], s[0] * a[1] - s[1] * a[0]], v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * f; if (!(v >= 0 && u + v <= 1)) continue;
    const t = (b[0] * q[0] + b[1] * q[1] + b[2] * q[2]) * f; if (t > 0 && t < tMax) { tMax = t; best = { t, triangle: i }; }
  }
  return best;
}
function compareRays(mesh, geometry, count, center, reach, rays, seed = 7) {
  const r = random(seed); let hits = 0;
  for (let i = 0; i < rays; i++) {
    const o = center.map(c => c + (r() - 0.5) * reach * 2), d = i % 7 ? [r() - 0.5, r() - 0.5, r() - 0.5] : [[1, 0, 0], [0, -1, 0], [0, 0, 1], [-1, 0, 0], [0, 1, 0], [0, 0, -1]][i / 7 % 6 | 0], a = raycast(mesh, o, d), b = everyTriangle(geometry, count, o, d);
    assert.ok(!a === !b && (!a || Math.abs(a.t - b.t) <= 1e-9 * Math.max(Math.abs(b.t), reach)), `ray ${i}: ${a?.t} instead of ${b?.t}`); hits += !!b;
  }
  return hits;
}

for (const n of [1, 2, 3, 4, 8, 9, 40, 1000, 30000]) test(`${n} triangles: structure and rays`, () => {
  const g = soup(n), { bounds } = meshBounds(g), tree = buildBVH(bounds, n, { workers: 0 }); examine(tree, bounds, n);
  const mesh = buildMesh(g, { workers: 0 }), hits = compareRays(mesh, g, n, [0.5, 0.5, 0.5], 0.6, n > 5000 ? 60 : 400); if (n >= 1000) assert.ok(hits > 20);
});

test('no triangles at all', async () => { for (const workers of [0, undefined]) { const m = await buildMesh({ positions: new Float32Array(0) }, { workers }); assert.equal(m.triangleCount, 0); assert.equal(m.nodeCount, 1); assert.equal(raycast(m, [0, 0, 0], [1, 0, 0]), null); } });

test('hard shapes: flat, equal, far away, tiny, huge, very uneven', () => {
  const same = { positions: new Float32Array(9 * 500).map((_, i) => [0, 0, 0, 1, 0, 0, 0, 1, 0][i % 9]) }, far = soup(3000, 1, 0.05); far.positions = far.positions.map(v => v + 100000);
  const uneven = soup(4000, 1, 0.01, 5); uneven.positions = uneven.positions.map((v, i) => v * 1.02 ** (i / 9 | 0) % 1e30);
  for (const [name, g, c, reach] of [['flat', plane(40), [20, 0, 20], 20], ['equal', same, [0, 0, 0], 2], ['far', far, [100000.5, 100000.5, 100000.5], 0.6], ['tiny', soup(3000, 1e-6), [5e-7, 5e-7, 5e-7], 6e-7], ['huge', soup(3000, 1e12), [5e11, 5e11, 5e11], 6e11], ['uneven', uneven, [0, 0, 0], 100]]) {
    const { bounds, count, ids } = meshBounds(g), tree = buildBVH(bounds, count, { workers: 0 }); examine(tree, bounds, count); assert.ok(tree.nodeCount <= Math.max(1, count - 1), name); assert.ok(ids.length); compareRays(buildMesh(g, { workers: 0 }), g, g.positions.length / 9, c, reach, 200);
  }
});

test('a tree of three triangles per leaf stays small', () => { const n = 30000, tree = buildBVH(meshBounds(sphere(87)).bounds, undefined, { workers: 0 }); assert.ok(tree.nodeCount < n / 8, `${tree.nodeCount} nodes`); assert.ok(tree.depth < 12); });

for (const workers of [1, 2, 7]) test(`${workers} workers give the same tree as none`, async () => {
  for (const g of [soup(50000), sphere(120), plane(100), soup(2), soup(20)]) {
    const { bounds, count } = meshBounds(g), before = bounds.slice(), a = buildBVH(bounds, count, { workers: 0 }), b = await buildBVH(bounds, count, { workers, createWorker: createNodeWorker });
    assert.equal(b.nodeCount, a.nodeCount); assert.equal(b.depth, a.depth); assert.ok(Math.abs(examine(b, bounds, count) / examine(a, bounds, count) - 1) < 1e-9); assert.deepEqual(bounds, before, 'input changed');
  }
});

test('a worker that fails rejects the build', async () => { await assert.rejects(buildBVH(meshBounds(soup(100)).bounds, 100, { workers: 2, createWorker: () => { const w = { postMessage() { queueMicrotask(() => w.onerror({ message: 'blocked' })); }, terminate() {} }; return w; } }), /blocked/); });

test('refit follows the moved surface', () => {
  const g = sphere(40), mesh = buildMesh(g, { workers: 0 }), moved = { ...g, positions: sphere(40, 2, 0.4).positions }, before = mesh.bounds; refitMesh(mesh, moved); assert.notDeepEqual(mesh.bounds, before); const { bounds, ids, count } = meshBounds(moved), back = new Int32Array(g.indices.length / 3).fill(-1); ids.forEach((t, i) => { back[t] = i; });
  assert.equal(count, mesh.triangleCount); examine({ ...mesh, order: mesh.order.map(t => back[t]) }, bounds, count); assert.ok(compareRays(mesh, moved, g.indices.length / 3, [0, 0, 0], 0.4, 200) > 190);
});

test('no ray slips through a closed surface', () => {
  const g = sphere(60), m = buildMesh(g, { workers: 0 }), r = random(3), c = i => Array.from(g.positions.subarray(g.indices[i] * 3, g.indices[i] * 3 + 3));
  for (let i = 0; i < 40000; i++) { const t = (r() * g.indices.length / 3 | 0) * 3, a = c(t), b = c(t + 1), f = i & 1 ? r() : 0, o = [0, 1, 2].map(() => Math.fround((r() - .5) * .3)), d = a.map((v, k) => v + (b[k] - v) * f - o[k]); assert.ok(raycast(m, o, d), `ray ${i}`); }
});

test('triangles without area are left out, numbers stay', () => { const positions = new Float32Array(27); positions.set([0, 0, 0, 1, 0, 0, 0, 1, 0], 9); const m = buildMesh({ positions }, { workers: 0 }); assert.equal(m.triangleCount, 1); assert.equal(raycast(m, [0.2, 0.2, 1], [0, 0, -1]).triangle, 1); });

test('stride and offset', () => { const g = soup(500), wide = new Float32Array(500 * 3 * 8).fill(NaN); for (let i = 0; i < 1500; i++) wide.set(g.positions.subarray(i * 3, i * 3 + 3), i * 8 + 2); assert.deepEqual(buildMesh({ positions: wide, stride: 8, offset: 2 }, { workers: 0 }).triangles, buildMesh(g, { workers: 0 }).triangles); });

test('wrong input is refused', () => {
  assert.throws(() => buildBVH([0, 0, 0, 1, 1, 1], 1, { workers: 0 }), TypeError); assert.throws(() => buildBVH(new Float32Array(6), 2, { workers: 0 }), TypeError); assert.throws(() => buildBVH(new Float32Array(6).fill(NaN), 1, { workers: 0 }), RangeError);
  assert.throws(() => buildMesh({ positions: new Float32Array(12) }, { workers: 0 }), RangeError); assert.throws(() => buildMesh({ positions: new Float32Array(9), indices: [0, 1, 7] }, { workers: 0 }), RangeError);
  assert.throws(() => traversalWGSL({ prefix: '1x' }), RangeError); assert.throws(() => traversalWGSL({ cull: 'both' }), RangeError);
});

test('shader text: names and bindings', () => { const s = traversalWGSL({ group: 2, binding: 5, prefix: 'rays', instances: true, stack: 9 }); assert.match(s, /@group\(2\) @binding\(6\) var<storage, read> raysTriangles/); assert.match(s, /fn raysClosest\(ray: RaysRay, mask: u32\) -> RaysHit/); assert.doesNotMatch(s, /bvh/i); assert.match(s, /array<vec2u, 9>/); });
