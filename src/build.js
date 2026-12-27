import { createKernel } from './kernel.js';
import { createNative, nativeModule } from './native.js';
import { buildBetter, buildParallel } from './parallel.js';
import { cutTriangles } from './pieces.js';

/** 32-bit words per node: 3 origin, 1 exponents and inner mask, 1 first child, 1 first primitive, 2 slot infos, 12 child boxes. */
export const NODE_WORDS = 20;
/** 32-bit words per triangle: three corners, each followed by one word. The first of these is the number of the triangle. */
export const TRIANGLE_WORDS = 12;
/** First word of an instance, where a node has the first coordinate of its origin. Not a number, so no node can have it. */
export const INSTANCE_TAG = 0x7fc0b7b7;

/** Price of testing a triangle, in visits of a node. 0.5 gave the fastest rays on every card and scene measured. */
const TRIANGLE_COST = 0.5;
/** Below this many primitives starting workers takes longer than building. */
const PARALLEL_FROM = 60000, SHARE = 16000;

/** Sums and differences of larger coordinates leave the range of 32 bits. */
const FARTHEST = 1e37;

let kernel = null;
/** Made when first needed: whoever only traces rays does not pay for it. */
const builder = () => kernel ??= createNative(nativeModule(), createKernel());

/** Longest chain of nodes: the number of stack entries a ray can need. Children always stand behind their parents. */
function depthOf(nodes, nodeCount) {
  const level = new Uint8Array(nodeCount); level[0] = 1; let depth = 1;
  for (let i = 0; i < nodeCount; i++) {
    let mask = nodes[i * 20 + 3] >>> 24, child = nodes[i * 20 + 4] & 0x1fffffff; const next = level[i] + 1;
    if (mask && next > depth) depth = next;
    for (; mask; mask &= mask - 1) level[child++] = next;
  }
  return depth;
}

function check(bounds, count) {
  if (!(bounds instanceof Float32Array) || bounds.length < count * 6) throw new TypeError(`bounds must be a Float32Array with 6 values for each of the ${count} primitives`);
  let sum = 0; for (let i = 0; i < count * 6; i++) sum += bounds[i] * 0;
  if (sum !== 0) throw new RangeError('bounds contain NaN or infinite values');
  const b = around(bounds, count); if (b.some(v => Math.abs(v) > FARTHEST)) throw new RangeError(`bounds reach farther than ${FARTHEST}`);
  // Areas are measured against the whole, otherwise they leave the range of 32 bits for very large or small scenes
  const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2], area = x * y + y * z + z * x; return area > 0 ? 1 / area : 1;
}

/** How many workers a build gets if nobody says: one for every SHARE primitives, but one core stays free, and more than twelve brought nothing. */
const defaultWorkers = count => typeof Worker === 'undefined' ? 0 : Math.max(1, Math.min(12, (globalThis.navigator?.hardwareConcurrency ?? 4) - 1, Math.ceil(count / SHARE)));

/**
 * Build a tree over boxes. Synchronous with `workers: 0`, otherwise a promise.
 * @see index.d.ts for the options
 */
export function buildBVH(bounds, count = bounds.length / 6, { primitiveCost = TRIANGLE_COST, workers, createWorker, optimize = false } = {}) {
  const scale = check(bounds, count), finish = r => { r.depth = depthOf(r.nodes, r.nodeCount); return r; }, alone = () => finish(builder().build(bounds, count, primitiveCost, scale, undefined, optimize));
  if (workers === 0) return alone();
  const n = workers ?? (createWorker ? 4 : defaultWorkers(count)); if (count < 2 || workers === undefined && (count < (optimize ? SHARE : PARALLEL_FROM) || !n)) return Promise.resolve().then(alone);
  return (optimize ? buildBetter : buildParallel)(bounds, count, { primitiveCost, scale, workers: n, createWorker }).then(finish);
}

/**
 * Tree over the instances of a scene. An instance takes the place of a node, so that a ray visits instances and nodes
 * in one common order, the near ones first. `seat(i, place)` writes instance i to that place in `words`.
 */
export function buildTop(bounds, count, deepest, words, seat) {
  const k = builder(), scale = check(bounds, count); let tree = k.build(bounds, count, 1, scale, 1);
  if (depthOf(tree.nodes, tree.nodeCount) > deepest) { tree = k.build(new Float32Array(count * 6), count, 1, 1, 1); const { order } = tree; refitNodes(tree.nodes, tree.nodeCount, (i, box) => box.set(bounds.subarray(order[i] * 6, order[i] * 6 + 6))); }
  const { nodes, nodeCount, order } = tree, at = new Uint32Array(nodeCount); let used = 1;
  for (let i = 0; i < nodeCount; i++) {
    const w = i * 20, o = at[i] * 20, inner = nodes[w + 3] >>> 24; let child = nodes[w + 4] & 0x1fffffff, all = 0; words.set(nodes.subarray(w, w + 20), o); words[o + 4] = used; words[o + 5] = 0;
    for (let s = 0; s < 8; s++) { const word = 6 + (s >> 2), shift = (s & 3) * 8, info = nodes[w + word] >>> shift & 255; if (!info) continue; all |= 1 << s; if (inner >> s & 1) at[child++] = used++; else { seat(order[nodes[w + 5] + (info & 31)], used++); words[o + word] = (words[o + word] & ~(255 << shift) | (32 | 24 + s) << shift) >>> 0; } }
    words[o + 3] = (words[o + 3] & 0xffffff | all << 24) >>> 0;
  }
  return used;
}

/**
 * A few dozen boxes that enclose a mesh more closely than one: nodes from the upper levels of its tree, as center and
 * half size. Turned instances get much smaller boxes from them than from the corners of the outermost box.
 */
export function hullOf({ nodes, triangleCount, bounds: b }) {
  const list = []; if (!triangleCount) return new Float32Array(6); const bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length), floats = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const open = i => { const w = i * 20, at = w * 4; let child = nodes[w + 4] & 0x1fffffff; for (let s = 0; s < 8; s++) { if (!bytes[at + 24 + s]) continue; const e = { box: [], node: bytes[at + 15] >> s & 1 ? child++ : -1 }; for (let k = 0; k < 3; k++) { const step = 2 ** signed[at + 12 + k], low = Math.max(b[k], floats[w + k] + step * bytes[at + 32 + k * 8 + s]), high = Math.min(b[3 + k], floats[w + k] + step * bytes[at + 56 + k * 8 + s]); e.box[k] = (low + high) / 2; e.box[3 + k] = (high - low) / 2; } const [, , , x, y, z] = e.box; e.size = e.node < 0 ? -1 : x * y + y * z + z * x; list.push(e); } };
  open(0); while (list.length < 32) { let best = -1; list.forEach((e, i) => { if (e.size >= 0 && (best < 0 || e.size > list[best].size)) best = i; }); if (best < 0) break; open(list.splice(best, 1)[0].node); }
  return Float32Array.from(list.flatMap(e => e.box));
}

/** Boxes of all triangles, and which of them exist at all: triangles without area cannot be hit and are left out. */
export function meshBounds({ positions, indices, stride = 3, offset = 0 }) {
  const count = indices ? indices.length / 3 : (Math.floor((positions.length - offset - 3) / stride) + 1) / 3; if (!Number.isInteger(count)) throw new RangeError('The number of corners is not a multiple of three');
  const bounds = new Float32Array(count * 6), ids = new Uint32Array(count); let n = 0;
  for (let i = 0; i < count; i++) {
    const a = offset + stride * (indices ? indices[i * 3] : i * 3), b = offset + stride * (indices ? indices[i * 3 + 1] : i * 3 + 1), c = offset + stride * (indices ? indices[i * 3 + 2] : i * 3 + 2);
    const ax = positions[a], ay = positions[a + 1], az = positions[a + 2], bx = positions[b], by = positions[b + 1], bz = positions[b + 2], cx = positions[c], cy = positions[c + 1], cz = positions[c + 2];
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az, area = Math.abs(uy * vz - uz * vy) + Math.abs(uz * vx - ux * vz) + Math.abs(ux * vy - uy * vx);
    if (area === 0) continue; if (!(area < Infinity)) throw new RangeError(`Triangle ${i} has a NaN, infinite or missing corner`);
    const o = n * 6; bounds[o] = Math.min(ax, bx, cx); bounds[o + 1] = Math.min(ay, by, cy); bounds[o + 2] = Math.min(az, bz, cz); bounds[o + 3] = Math.max(ax, bx, cx); bounds[o + 4] = Math.max(ay, by, cy); bounds[o + 5] = Math.max(az, bz, cz); ids[n++] = i;
  }
  return { bounds: bounds.subarray(0, n * 6), ids: ids.subarray(0, n), count: n };
}

/** Triangles in tree order, as the shader reads them. */
function fill(triangles, order, { positions, indices, stride = 3, offset = 0 }) {
  const f = new Float32Array(triangles.buffer, triangles.byteOffset, triangles.length);
  for (let i = 0, o = 0; i < order.length; i++, o += 12) {
    const t = order[i]; let a = t * 3, b = a + 1, c = a + 2; if (indices) { a = indices[a]; b = indices[b]; c = indices[c]; } a = offset + stride * a; b = offset + stride * b; c = offset + stride * c;
    f[o] = positions[a]; f[o + 1] = positions[a + 1]; f[o + 2] = positions[a + 2]; triangles[o + 3] = t; f[o + 4] = positions[b]; f[o + 5] = positions[b + 1]; f[o + 6] = positions[b + 2]; f[o + 8] = positions[c]; f[o + 9] = positions[c + 1]; f[o + 10] = positions[c + 2];
  }
}

const around = (bounds, count) => { const b = count ? [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity] : [0, 0, 0, 0, 0, 0]; for (let i = 0; i < count * 6; i += 6) for (let k = 0; k < 3; k++) { if (bounds[i + k] < b[k]) b[k] = bounds[i + k]; if (bounds[i + 3 + k] > b[3 + k]) b[3 + k] = bounds[i + 3 + k]; } return b; };

/** Build a tree over a triangle mesh. Synchronous with `workers: 0`, otherwise a promise. */
export function buildMesh(geometry, { split = 0, ...options } = {}) {
  if (!(split >= 0 && split <= 15)) throw new RangeError('split must be between 0 and 15');
  const whole = meshBounds(geometry), { bounds, ids, count } = split ? cutTriangles(geometry, whole, split) : whole, finish = tree => {
    const { order } = tree; for (let i = 0; i < count; i++) order[i] = ids[order[i]];
    const triangles = new Uint32Array(Math.max(1, count) * TRIANGLE_WORDS); fill(triangles, order, geometry);
    return { nodes: tree.nodes, nodeCount: tree.nodeCount, depth: tree.depth, triangles, triangleCount: count, order, bounds: around(bounds, count) };
  }, tree = buildBVH(bounds, count, options);
  return tree instanceof Promise ? tree.then(finish) : finish(tree);
}

/** Recompute all boxes from the bottom up. `boxOf(i, box)` writes the box of the i-th primitive in tree order. Returns the outermost box. */
export function refitNodes(nodes, nodeCount, boxOf) {
  const k = builder(), out = k.views(nodes), boxes = new Float32Array(nodeCount * 6), box = new Float32Array(6), one = new Float32Array(6);
  const merge = (a, b) => { for (let i = 0; i < 3; i++) { if (b[i] < a[i]) a[i] = b[i]; if (b[3 + i] > a[3 + i]) a[3 + i] = b[3 + i]; } }, clear = b => { b[0] = b[1] = b[2] = Infinity; b[3] = b[4] = b[5] = -Infinity; };
  for (let i = nodeCount - 1; i >= 0; i--) {
    const w = i * 20, b = w * 4, inner = nodes[w + 3] >>> 24, parent = boxes.subarray(i * 6, i * 6 + 6), infos = out.bytes.subarray(b + 24, b + 32), first = nodes[w + 4] & 0x1fffffff; let child = first, largest = -1, turn = 0; clear(parent);
    for (let s = 0; s < 8; s++) {
      if (!infos[s]) continue;
      if (inner >> s & 1) { box.set(boxes.subarray(child * 6, child * 6 + 6)); child++; const x = box[3] - box[0], y = box[4] - box[1], z = box[5] - box[2], area = x * y + y * z + z * x; if (area > largest) { largest = area; turn = 7 ^ s; } } else { clear(box); for (let j = 0; j < 3; j++) if (infos[s] >> 5 + j & 1) { boxOf(nodes[w + 5] + (infos[s] & 31) + j, one); merge(box, one); } }
      k.childBoxes.set(box, s * 6); merge(parent, box);
    }
    nodes[w + 4] = (first | turn << 29) >>> 0; k.quantise(out, i, parent, infos);
  }
  return Array.from(boxes.subarray(0, 6));
}

/**
 * Adapt a tree to moved corners without rebuilding it. Same triangles, same order, new positions. Much faster than a
 * build, but the more the shape changes the slower the rays get.
 */
export function refitMesh(mesh, geometry) {
  if (!mesh.triangleCount) return mesh;
  fill(mesh.triangles, mesh.order, geometry); const { positions, indices, stride = 3, offset = 0 } = geometry;
  mesh.bounds = refitNodes(mesh.nodes, mesh.nodeCount, (i, box) => {
    const t = mesh.order[i] * 3, a = offset + stride * (indices ? indices[t] : t), b = offset + stride * (indices ? indices[t + 1] : t + 1), c = offset + stride * (indices ? indices[t + 2] : t + 2);
    for (let k = 0; k < 3; k++) { const p = positions[a + k], q = positions[b + k], r = positions[c + k]; box[k] = Math.min(p, q, r); box[3 + k] = Math.max(p, q, r); }
  });
  return mesh;
}
