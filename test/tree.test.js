import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildBVH, buildMesh, meshBounds, nearestPoint, raycast, refitMesh, traversalWGSL } from '../src/index.js';
import { createNodeWorker } from '../src/node.js';
import { createKernel } from '../src/kernel.js';
import { createNative, nativeModule } from '../src/native.js';
import { plane, random, soup, sphere } from './shapes.js';

/** Walk the whole tree: every primitive exactly once, every box around everything below it, depth as stated. */
function examine(tree, bounds, count) {
  const { nodes, nodeCount, order, depth } = tree, bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed = new Int8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), floats = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const seen = new Uint8Array(count), visited = new Uint8Array(nodeCount); let deepest = 0, area = 0;
  const visit = (i, level) => {
    assert.equal(visited[i]++, 0, 'node reached twice'); deepest = Math.max(deepest, level); const w = i * 20, b = w * 4, all = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let child = nodes[w + 4] & 0x1fffffff, largest = 0; const favourite = 7 ^ nodes[w + 4] >>> 29, inner = [];
    for (let s = 0; s < 8; s++) {
      const info = bytes[b + 24 + s]; if (!info) continue; let inside;
      if (bytes[b + 15] >> s & 1) { assert.equal(info, 32 + 24 + s); assert.ok(child > i, 'children stand behind their parent'); inside = visit(child++, level + 1); const e = [0, 1, 2].map(a => inside[a + 3] - inside[a]); inner[s] = Math.fround(e[0] * e[1] + e[1] * e[2] + e[2] * e[0]); largest = Math.max(largest, inner[s]); }
      else { inside = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let j = 0; j < 3; j++) if (info >> 5 + j & 1) { const p = order[nodes[w + 5] + (info & 31) + j]; assert.equal(seen[p]++, 0, 'primitive stored twice'); for (let a = 0; a < 3; a++) { inside[a] = Math.min(inside[a], bounds[p * 6 + a]); inside[a + 3] = Math.max(inside[a + 3], bounds[p * 6 + a + 3]); } } }
      for (let a = 0; a < 3; a++) { const step = 2 ** signed[b + 12 + a], low = floats[w + a] + bytes[b + 32 + a * 8 + s] * step, high = floats[w + a] + bytes[b + 56 + a * 8 + s] * step; assert.ok(low <= inside[a] && high >= inside[a + 3], `box too small: ${low} ${high} for ${inside[a]} ${inside[a + 3]}`); all[a] = Math.min(all[a], inside[a]); all[a + 3] = Math.max(all[a + 3], inside[a + 3]); }
    }
    if (inner.length) assert.ok(inner[favourite] >= largest * (1 - 1e-6), 'rays for any hit start with the largest child');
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

/** The tree without the numbers that depend on the order in which the nodes were written. */
function shape({ nodes, order }) {
  const bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), list = [], open = [0];
  while (open.length) { const w = open.pop() * 20; let child = nodes[w + 4] & 0x1fffffff; list.push(nodes.subarray(w, w + 4), nodes[w + 4] >>> 29, nodes.subarray(w + 6, w + 20)); for (let s = 0; s < 8; s++) { const info = bytes[w * 4 + 24 + s]; if (bytes[w * 4 + 15] >> s & 1) open.push(child++); else for (let j = 0; j < 3; j++) if (info >> 5 + j & 1) list.push(order[nodes[w + 5] + (info & 31) + j]); } }
  return list;
}

test('WebAssembly and JavaScript make the same tree, bit for bit', () => {
  const js = createKernel(), native = createNative(nativeModule(), js), r = random(11), line = new Float32Array(6 * 700).map((_, i) => i % 6 % 3 ? 0 : i / 6 | 0), zeros = new Float32Array(6 * 300).map((_, i) => i & 1 ? -0 : 0); assert.notEqual(native, js);
  const uneven = soup(4000, 1, 0.01, 5); uneven.positions = uneven.positions.map((v, i) => v * 1.02 ** (i / 9 | 0) % 1e30); const tiny = soup(500, 1e-20);
  const sets = [...Array.from({ length: 40 }, (_, i) => soup(i + 1, 1, 0.3, i)), soup(3000), soup(20000, 100, 3), sphere(90), plane(60), uneven, tiny].map(g => meshBounds(g).bounds); sets.push(line, zeros, Float32Array.from({ length: 6 * 900 }, (_, i) => (i % 6 < 3 ? 0 : 4) + Math.floor(r() * 4)));
  for (const bounds of sets) for (const [cost, most] of [[0.5, 3], [1, 1]]) { const count = bounds.length / 6, all = [0, 1, 2].map(k => { let low = Infinity, high = -Infinity; for (let i = k; i < bounds.length; i += 6) { low = Math.min(low, bounds[i]); high = Math.max(high, bounds[i + 3]); } return high - low; }), scale = 1 / (all[0] * all[1] + all[1] * all[2] + all[2] * all[0] || 1), a = js.build(bounds, count, cost, scale, most), b = native.build(bounds, count, cost, scale, most); assert.equal(b.nodeCount, a.nodeCount); assert.deepEqual(b.nodes, a.nodes); assert.deepEqual(b.order, a.order); }
});

test('without WebAssembly the library still builds', () => {
  const run = `import { createHash } from 'node:crypto'; import { meshBounds, buildBVH } from './src/index.js'; import { createNodeWorker } from './src/node.js'; import { soup } from './test/shapes.js'; const { bounds, count } = meshBounds(soup(3000)); for (const workers of [0, 2]) console.log(typeof WebAssembly, createHash('sha256').update((await buildBVH(bounds, count, { workers, createWorker: createNodeWorker })).nodes).digest('hex'));`;
  const [without, normal] = ['delete globalThis.WebAssembly;', ''].map(start => execFileSync(process.execPath, ['--input-type=module', '--import', `data:text/javascript,${start}`, '-e', run], { cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8' }).trim().split(/\s+/)); assert.deepEqual([without[0], normal[0]], ['undefined', 'object']); assert.deepEqual([without[1], without[3]], [normal[1], normal[3]]);
});

for (const workers of [1, 2, 7]) test(`${workers} workers give the same tree as none`, async () => {
  for (const g of [soup(50000), sphere(120), plane(100), soup(2), soup(20)]) {
    const { bounds, count } = meshBounds(g), before = bounds.slice(), a = buildBVH(bounds, count, { workers: 0 }), b = await buildBVH(bounds, count, { workers, createWorker: createNodeWorker });
    assert.equal(b.nodeCount, a.nodeCount); assert.equal(b.depth, a.depth); examine(a, bounds, count); examine(b, bounds, count); assert.deepEqual(shape(b), shape(a)); assert.deepEqual(bounds, before, 'input changed');
  }
});

test('a worker that fails rejects the build', async () => { await assert.rejects(buildBVH(meshBounds(soup(100)).bounds, 100, { workers: 2, createWorker: () => { const w = { postMessage() { queueMicrotask(() => w.onerror({ message: 'blocked' })); }, terminate() {} }; return w; } }), /blocked/); });

/** Nearest point of a triangle by the regions it can lie in (Ericson 2005, 5.1.5), unlike the way the library goes. */
function onTriangle(p, a, b, c) {
  const sub = (x, y) => x.map((v, k) => v - y[k]), dot = (x, y) => x[0] * y[0] + x[1] * y[1] + x[2] * y[2], at = (o, d, t) => o.map((v, k) => v + d[k] * t), ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), bp = sub(p, b), cp = sub(p, c);
  const d1 = dot(ab, ap), d2 = dot(ac, ap); if (d1 <= 0 && d2 <= 0) return a; const d3 = dot(ab, bp), d4 = dot(ac, bp); if (d3 >= 0 && d4 <= d3) return b; const vc = d1 * d4 - d3 * d2; if (vc <= 0 && d1 >= 0 && d3 <= 0) return at(a, ab, d1 / (d1 - d3));
  const d5 = dot(ab, cp), d6 = dot(ac, cp); if (d6 >= 0 && d5 <= d6) return c; const vb = d5 * d2 - d1 * d6; if (vb <= 0 && d2 >= 0 && d6 <= 0) return at(a, ac, d2 / (d2 - d6)); const va = d3 * d6 - d5 * d4; if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return at(b, sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6));
  const s = 1 / (va + vb + vc); return at(at(a, ab, vb * s), ac, vc * s);
}

test('nearest point: as near as a search through all triangles', () => {
  for (const [g, center, size] of [[soup(3000), [.5, .5, .5], 1.5], [sphere(20), [0, 0, 0], 3], [plane(12), [6, 0, 6], 20], [soup(1), [.5, .5, .5], 2]]) {
    const mesh = buildMesh(g, { workers: 0 }), count = (g.indices ?? g.positions).length / (g.indices ? 3 : 9), r = random(21);
    for (let i = 0; i < 150; i++) {
      const p = center.map(c => c + (r() - .5) * size); let least = Infinity; for (let t = 0; t < count; t++) { const q = onTriangle(p, corner(g, t, 0), corner(g, t, 1), corner(g, t, 2)); least = Math.min(least, Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2])); }
      const n = nearestPoint(mesh, p), away = Math.hypot(...n.point.map((v, k) => v - p[k])), q = [0, 1, 2].map(k => corner(g, n.triangle, 0)[k] * (1 - n.u - n.v) + corner(g, n.triangle, 1)[k] * n.u + corner(g, n.triangle, 2)[k] * n.v);
      assert.ok(Math.abs(n.distance - least) < 1e-6 * size, `${n.distance} instead of ${least}`); assert.ok(Math.abs(away - least) < 1e-5 * size); assert.ok(Math.hypot(...q.map((v, k) => v - n.point[k])) < 1e-6 * size);
      assert.equal(nearestPoint(mesh, p, least * .999), null); assert.ok(nearestPoint(mesh, p, least * 1.001));
    }
  }
  assert.equal(nearestPoint(buildMesh({ positions: new Float32Array(0) }, { workers: 0 }), [0, 0, 0]), null);
});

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
  assert.throws(() => buildMesh({ positions: new Float32Array(12) }, { workers: 0 }), RangeError); assert.throws(() => buildMesh({ positions: new Float32Array(9), indices: [0, 1, 7] }, { workers: 0 }), RangeError); assert.throws(() => buildBVH(new Float32Array([0, 0, 0, 1, 1, 1e38]), 1, { workers: 0 }), RangeError);
  assert.throws(() => traversalWGSL({ prefix: '1x' }), RangeError); assert.throws(() => traversalWGSL({ cull: 'both' }), RangeError);
});

test('shader text: names and bindings', () => { const s = traversalWGSL({ group: 2, binding: 5, prefix: 'rays', instances: true, stack: 9 }); assert.match(s, /@group\(2\) @binding\(6\) var<storage, read> raysTriangles/); assert.match(s, /fn raysClosest\(ray: RaysRay, mask: u32\) -> RaysHit/); assert.doesNotMatch(s, /bvh/i); assert.match(s, /array<vec2u, 9>/); });
