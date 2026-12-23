import { buildTop, hullOf, INSTANCE_TAG } from './build.js';
import { traversalWGSL } from './wgsl.js';

/** Levels the shader allows for the tree over the instances. */
const TOP_DEPTH = 16;

/**
 * Levels a tree from the graphics card over at most `count` triangles may have, for the stack of the shader. Balanced,
 * log2 / 3 would do. What is above that is room for trees that follow the geometry, and the builder keeps to the limit.
 */
export const levelsFor = count => 6 + Math.ceil(Math.log2(Math.max(2, count)) / 2);
/** Nodes such a tree needs at most: every node has at least four children, or holds at least four triangles. */
const nodesFor = count => Math.floor(count / 3) + 1;
/** One box in the form of `hullOf`. */
const hullFrom = b => { if (b?.length !== 6) throw new RangeError('With instances, a mesh from the graphics card needs bounds: lowest and highest corner it will ever reach'); return Float32Array.from([0, 1, 2, 3, 4, 5], k => k < 3 ? (b[k] + b[k + 3]) / 2 : (b[k] - b[k - 3]) / 2); };

/** Limits to request from the adapter so that large scenes fit: `adapter.requestDevice({ requiredLimits: requiredLimits(adapter) })`. */
export const requiredLimits = adapter => ({ maxStorageBufferBindingSize: adapter.limits.maxStorageBufferBindingSize, maxBufferSize: adapter.limits.maxBufferSize });

/** World to object as three rows, from a column-major 4 x 4 matrix as three.js, glTF and gl-matrix store it. */
function invertRows(m, out, o) {
  const a = m[0], b = m[4], c = m[8], d = m[1], e = m[5], f = m[9], g = m[2], h = m[6], i = m[10], A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, det = a * A + b * B + c * C, s = 1 / det;
  if (!(Math.abs(det) > 0 && Math.abs(s) < Infinity)) throw new RangeError('The matrix of an instance cannot be inverted');
  const r = [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d];
  for (let k = 0; k < 3; k++) { const x = r[k * 3] * s, y = r[k * 3 + 1] * s, z = r[k * 3 + 2] * s; out[o + k * 4] = x; out[o + k * 4 + 1] = y; out[o + k * 4 + 2] = z; out[o + k * 4 + 3] = -(x * m[12] + y * m[13] + z * m[14]); }
}

/**
 * Meshes, and optionally instances of them, in the buffers the shader reads.
 *
 * Without `maxInstances` there is exactly one mesh and one level. With it every mesh can appear any number of times
 * with its own matrix, and `setInstances` may be called every frame.
 *
 * In place of a mesh there may be room for one, `{ maxTriangles, bounds }`, to be filled by a `BvhBuilder`.
 */
export class BvhScene {
  constructor(device, { meshes, maxInstances = 0, label = 'widebvh' }) {
    if (!meshes?.length) throw new RangeError('A scene needs at least one mesh'); if (!maxInstances && meshes.length > 1) throw new RangeError('Several meshes need maxInstances');
    // Instances stand among the nodes. A node has at least two children, so there are always fewer nodes than instances
    const top = maxInstances * 2; let nodes = top, triangles = 0;
    this.device = device; this.maxInstances = maxInstances; this.count = 0;
    this.meshes = meshes.map(m => { if (!m.nodes && !(m.maxTriangles > 0)) throw new RangeError('A mesh is what buildMesh returns, or { maxTriangles } above 0'); const maxTriangles = m.maxTriangles && Math.ceil(m.maxTriangles), r = { root: nodes, first: triangles, maxTriangles, nodeCount: maxTriangles ? nodesFor(maxTriangles) : m.nodeCount, triangleCount: maxTriangles ?? m.triangleCount }; nodes += r.nodeCount; triangles += Math.max(1, r.triangleCount); return r; });
    const make = (name, size) => {
      const most = Math.min(device.limits.maxStorageBufferBindingSize, device.limits.maxBufferSize); if (size > most) throw new RangeError(`The ${name} need ${size} bytes in one buffer, this device allows ${most}. Request it with requiredLimits(adapter)`);
      return device.createBuffer({ label: `${label} ${name}`, size, usage: 0x80 | 0x8 | 0x4 });   // STORAGE | COPY_DST | COPY_SRC
    };
    this.nodes = make('nodes', nodes * 80); this.triangles = make('triangles', triangles * 48);
    this.stack = Math.max(...meshes.map(m => m.maxTriangles ? levelsFor(m.maxTriangles) : m.depth)) + (maxInstances ? TOP_DEPTH : 0); meshes.forEach((m, i) => { if (!m.maxTriangles) this.updateMesh(i, m); else if (maxInstances) this.setBounds(i, m.bounds); });
    if (maxInstances) { this.u32 = new Uint32Array(maxInstances * 40); this.f32 = new Float32Array(this.u32.buffer); this.boxes = new Float32Array(maxInstances * 6); this.setInstances([]); }
  }

  /** Upload a mesh again after `refitMesh`. A rebuilt one fits only if it has as many nodes and triangles as before. */
  updateMesh(index, mesh) {
    const at = this.meshes[index], queue = this.device.queue; if (!at || at.maxTriangles || mesh.nodeCount !== at.nodeCount || mesh.triangleCount !== at.triangleCount) throw new RangeError('The mesh does not fit into the place of the old one');
    at.hull = this.maxInstances ? hullOf(mesh) : null; let nodes = mesh.nodes;
    if (at.root || at.first) { nodes = nodes.slice(); for (let i = 0; i < nodes.length; i += 20) { nodes[i + 4] += at.root; nodes[i + 5] += at.first; } }
    queue.writeBuffer(this.nodes, at.root * 80, nodes); queue.writeBuffer(this.triangles, at.first * 48, mesh.triangles);
  }

  /** Another box for a mesh from the graphics card. It counts from the next `setInstances` on. */
  setBounds(index, bounds) { this.meshes[index].hull = hullFrom(bounds); }

  /**
   * Place the instances: `{ mesh, matrix, id, mask }`. `matrix` leads from the mesh to the world, column by column.
   * `id` comes back as `hit.instance` (default: position in the list), rays only see instances that share a bit with
   * their mask (default: all bits).
   */
  setInstances(list) {
    const n = list.length, { f32, u32, boxes, device } = this; if (!this.maxInstances || n > this.maxInstances) throw new RangeError(`Room for ${this.maxInstances} instances, not ${n}`);
    this.count = n;
    for (let i = 0; i < n; i++) {
      const m = list[i].matrix, { hull } = this.meshes[list[i].mesh];
      for (let r = 0; r < 3; r++) {
        const x = m[r], y = m[4 + r], z = m[8 + r], ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), move = m[12 + r]; let low = Infinity, high = -Infinity, reach = 0;
        for (let k = 0; k < hull.length; k += 6) { const c = x * hull[k] + y * hull[k + 1] + z * hull[k + 2], h = ax * hull[k + 3] + ay * hull[k + 4] + az * hull[k + 5], far = ax * Math.abs(hull[k]) + ay * Math.abs(hull[k + 1]) + az * Math.abs(hull[k + 2]) + h; if (c - h < low) low = c - h; if (c + h > high) high = c + h; if (far > reach) reach = far; }
        // The shader turns the ray into the mesh with 32 bits, so the box gets a little air
        const air = (reach + Math.abs(move)) * 4e-7; boxes[i * 6 + r] = low + move - air; boxes[i * 6 + 3 + r] = high + move + air;
      }
    }
    const used = buildTop(boxes.subarray(0, n * 6), n, TOP_DEPTH, u32, (i, place) => { const x = list[i], o = place * 20; u32[o] = INSTANCE_TAG; u32[o + 1] = this.meshes[x.mesh].root; u32[o + 2] = x.id ?? i; u32[o + 3] = x.mask ?? 0xffffffff; invertRows(x.matrix, f32, o + 4); });
    device.queue.writeBuffer(this.nodes, 0, u32, 0, used * 20);
  }

  /** The matching shader text. Options as for `traversalWGSL`, `instances` and `stack` are filled in. */
  wgsl(options = {}) { return traversalWGSL({ ...options, instances: !!this.maxInstances, stack: this.stack }); }

  /** Entries for a bind group layout or a bind group, to be mixed with your own bindings. */
  layoutEntries(binding = 0, visibility = 4) { return [0, 1].map(i => ({ binding: binding + i, visibility, buffer: { type: 'read-only-storage' } })); }
  bindEntries(binding = 0) { return [this.nodes, this.triangles].map((buffer, i) => ({ binding: binding + i, resource: { buffer } })); }

  destroy() { this.nodes.destroy(); this.triangles.destroy(); }
}
