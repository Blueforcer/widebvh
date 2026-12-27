import { grow } from '../examples/forest/world.js';
import { random, soup } from '../test/shapes.js';

const SAMPLES = 'https://raw.githubusercontent.com/KhronosGroup/glTF-Sample-Assets/main/Models/';
/** Triangles of a glTF file (separate .bin), all nodes with their matrices, as one list of corners. */
async function gltf(name) {
  const base = `${SAMPLES}${name}/glTF/`, j = await (await fetch(`${base}${name}.gltf`)).json(), bins = await Promise.all(j.buffers.map(async b => (await fetch(base + b.uri)).arrayBuffer())), out = [];
  const read = i => { const a = j.accessors[i], v = j.bufferViews[a.bufferView], n = { SCALAR: 1, VEC3: 3 }[a.type], T = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }[a.componentType], step = (v.byteStride ?? n * T.BYTES_PER_ELEMENT) / T.BYTES_PER_ELEMENT, s = new T(bins[v.buffer], (v.byteOffset ?? 0) + (a.byteOffset ?? 0), (a.count - 1) * step + n), r = new T(a.count * n); for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) r[k * n + c] = s[k * step + c]; return r; };
  const mul = (a, b) => { const r = new Array(16).fill(0); for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) for (let k = 0; k < 4; k++) r[c * 4 + i] += a[k * 4 + i] * b[c * 4 + k]; return r; };
  const local = n => { if (n.matrix) return n.matrix; const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [a, b, c] = n.scale ?? [1, 1, 1], [p, q, r] = n.translation ?? [0, 0, 0]; return [(1 - 2 * (y * y + z * z)) * a, 2 * (x * y + z * w) * a, 2 * (x * z - y * w) * a, 0, 2 * (x * y - z * w) * b, (1 - 2 * (x * x + z * z)) * b, 2 * (y * z + x * w) * b, 0, 2 * (x * z + y * w) * c, 2 * (y * z - x * w) * c, (1 - 2 * (x * x + y * y)) * c, 0, p, q, r, 1]; };
  const visit = (i, m) => { const n = j.nodes[i], w = mul(m, local(n)); if (n.mesh !== undefined) for (const p of j.meshes[n.mesh].primitives) { const v = read(p.attributes.POSITION), x = p.indices === undefined ? Uint32Array.from({ length: v.length / 3 }, (_, k) => k) : read(p.indices), t = new Float32Array(x.length * 3); for (let k = 0; k < x.length; k++) { const o = x[k] * 3; for (let r = 0; r < 3; r++) t[k * 3 + r] = w[r] * v[o] + w[4 + r] * v[o + 1] + w[8 + r] * v[o + 2] + w[12 + r]; } out.push(t); } for (const c of n.children ?? []) visit(c, w); };
  for (const n of j.scenes[j.scene ?? 0].nodes) visit(n, [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]); const total = new Float32Array(out.reduce((s, t) => s + t.length, 0)); let o = 0; for (const t of out) { total.set(t, o); o += t.length; } return total;
}

/** A wood: hills, trunks, and leaves in every direction. Small overlapping triangles, the hard case for any tree. */
function wood(trees, leaves) {
  const r = random(42), P = [], tri = (...v) => { for (const x of v) P.push(x); }, h = (x, z) => 3 * Math.sin(x * .05) * Math.cos(z * .04) + Math.sin(x * .21 + z * .17), size = 100, n = 260;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const a = (i / n - .5) * 2 * size, b = (j / n - .5) * 2 * size, s = 2 * size / n, p = [a, h(a, b), b], q = [a + s, h(a + s, b), b], u = [a + s, h(a + s, b + s), b + s], v = [a, h(a, b + s), b + s]; tri(...p, ...u, ...q, ...p, ...v, ...u); }
  for (let t = 0; t < trees; t++) {
    const x = (r() - .5) * 190, z = (r() - .5) * 190, y = h(x, z), H = 6 + r() * 6, R = .15 + r() * .15; for (let k = 0; k < 8; k++) { const a = k / 8 * 2 * Math.PI, b = (k + 1) / 8 * 2 * Math.PI, p = [x + R * Math.cos(a), y - 1, z + R * Math.sin(a)], q = [x + R * Math.cos(b), y - 1, z + R * Math.sin(b)]; tri(...p, x, y + H, z, ...q); }
    for (let l = 0; l < leaves; l++) { const f = .3 + .7 * r(), w = (1.05 - f) * H * .45, a = r() * 6.2832, d = Math.sqrt(r()) * w, c = [x + d * Math.cos(a), y + f * H, z + d * Math.sin(a)], e = () => (r() - .5) * .35, s = [e(), e(), e()], u = [e(), e(), e()]; tri(c[0] - s[0], c[1] - s[1], c[2] - s[2], c[0] + s[0], c[1] + s[1], c[2] + s[2], c[0] + u[0], c[1] + u[1], c[2] + u[2]); }
  }
  return Float32Array.from(P);
}

/** A hall of steel: columns, trusses and braces out of square bars, two long triangles on each side, and crates on the floor. */
function girders() {
  const P = [], tri = (a, b, c) => P.push(...a, ...b, ...c), sub = (a, b) => a.map((v, k) => v - b[k]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = v => { const l = Math.hypot(...v); return v.map(x => x / l); };
  const bar = (a, b, w) => { const d = unit(sub(b, a)), s = unit(cross(d, Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0])), u = cross(s, d), at = (p, i) => p.map((v, k) => v + ((i & 1 ? 1 : -1) * s[k] + (i & 2 ? 1 : -1) * u[k]) * w / 2); for (const [i, j] of [[0, 1], [1, 3], [3, 2], [2, 0]]) { tri(at(a, i), at(b, i), at(b, j)); tri(at(a, i), at(b, j), at(a, j)); } tri(at(a, 0), at(a, 1), at(a, 3)); tri(at(a, 0), at(a, 3), at(a, 2)); tri(at(b, 0), at(b, 3), at(b, 1)); tri(at(b, 0), at(b, 2), at(b, 3)); };
  const r = random(5), L = 120, W = 40, H = 14; tri([-W, 0, -L], [-W, 0, L], [W, 0, L]); tri([-W, 0, -L], [W, 0, L], [W, 0, -L]);
  for (let z = -L; z <= L; z += 8) { for (const x of [-W, W]) bar([x, 0, z], [x, H, z], .4); bar([-W, H, z], [0, H + 8, z], .3); bar([W, H, z], [0, H + 8, z], .3); bar([-W, H, z], [W, H, z], .3);
    for (let i = 0; i < 10; i++) { const x = -W + i * 8, y = x => H + 8 * (1 - Math.abs(x) / W); bar([x, H, z], [x + 4, y(x + 4), z], .12); bar([x + 4, y(x + 4), z], [x + 8, H, z], .12); }
    if (z < L) { for (const x of [-W, W]) { bar([x, 0, z], [x, H, z + 8], .12); bar([x, H, z], [x, 0, z + 8], .12); } for (let i = 0; i < 10; i++) { const x = -W + i * 8, y = x => H + 8 * (1 - Math.abs(x) / W); bar([x, y(x), z], [x + 8, y(x + 8), z + 8], .08); bar([x + 8, y(x + 8), z], [x, y(x), z + 8], .08); bar([x, y(x), z], [x, y(x), z + 8], .1); } } }
  for (let i = 0; i < 60; i++) { const a = [(r() - .5) * 70, r() * 2, (r() - .5) * 220], l = 10 + r() * 30, t = r() * 6.283; bar(a, [a[0] + l * Math.cos(t), a[1] + 4 + r() * 8, a[2] + l * Math.sin(t)], .15 + r() * .3); }
  for (let i = 0; i < 4000; i++) { const c = [(r() - .5) * 76, r() * 3, (r() - .5) * 236], e = .2 + r() * 1.2; bar(c, [c[0] + (r() - .5) * .1, c[1] + e, c[2] + (r() - .5) * .1], e * .8); }
  return Float32Array.from(P);
}

/** The forest of the demo: a few meshes, tens of thousands of instances. */
async function forest() {
  const { geometries, list } = await grow(), flat = g => { if (!g.indices) return g.positions; const p = new Float32Array(g.indices.length * 3); g.indices.forEach((v, i) => { p[i * 3] = g.positions[v * 3]; p[i * 3 + 1] = g.positions[v * 3 + 1]; p[i * 3 + 2] = g.positions[v * 3 + 2]; }); return p; }; return { meshes: geometries.map(flat), instances: list };
}

/** `load` gives the corners of all triangles, or meshes and instances. Eye, target, and the direction towards the sun. */
export const SCENES = {
  sponza: { title: 'Sponza', load: () => gltf('Sponza'), eye: [-8, 1.6, -.3], target: [10, 4.2, .4], sun: [.25, .95, .18] },
  dragon: { title: 'Dragon with cloth', load: () => gltf('DragonAttenuation'), auto: [.25, .3, 1], sun: [.4, .8, .45] },
  wood: { title: 'Wood', load: async () => wood(1500, 1500), eye: [0, 5, 60], target: [10, 4, 0], sun: [.4, .8, .3] },
  forest: { title: 'Forest, instanced', load: forest, eye: [3.5, 3.7, 46], target: [3.5, 4.4, 30], sun: [-.33, .30, -.9] },
  girders: { title: 'Girders', load: async () => girders(), eye: [-20, 3, 100], target: [10, 8, 0], sun: [.3, .8, .4] },
  soup: { title: 'Random triangles', load: async () => soup(1000000, 100, .012).positions, eye: [50, 50, 50], target: [90, 60, 80], sun: [.3, .8, .4] },
};
