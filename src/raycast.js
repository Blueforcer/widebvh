const popcount = x => { x -= x >>> 1 & 0x55; x = (x & 0x33) + (x >>> 2 & 0x33); return x + (x >>> 4) & 15; };
const stack = [];
/** Rounding of the box test, so that a ray through a corner of a box does not miss it. */
const AIR = 1 + 1e-15;

/**
 * One ray against a mesh on the processor, for picking and for tests. Walks the same nodes in the same order as the
 * shader. Returns `{ t, u, v, triangle }` of the nearest hit, or null.
 */
export function raycast(mesh, origin, direction, tMin = 0, tMax = Infinity) {
  if (!mesh.triangleCount) return null;
  const { nodes, triangles } = mesh, view = mesh.view ??= { bytes: new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed: new Int8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), origins: new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length), corners: new Float32Array(triangles.buffer, triangles.byteOffset, triangles.length) };
  const { bytes, signed, origins, corners } = view, [ox, oy, oz] = origin, [dx, dy, dz] = direction, invert = d => 1 / (Math.abs(d) < 1e-18 ? 1e-18 : d), ix = invert(dx), iy = invert(dy), iz = invert(dz);
  // Two axes across the ray
  const square = dx * dx + dy * dy + dz * dz, l = 1 / Math.sqrt(square), nx = dx * l, ny = dy * l, nz = dz * l, side = nz >= 0 ? 1 : -1, k = -1 / (side + nz), h = nx * ny * k, xx = 1 + side * nx * nx * k, xy = side * h, xz = -side * nx, yx = h, yy = side + ny * ny * k, yz = -ny;
  const octant = 7 - ((dx < 0 ? 4 : 0) | (dy < 0 ? 2 : 0) | (dz < 0 ? 1 : 0)), fx = ix < 0 ? 24 : 0, fy = iy < 0 ? 24 : 0, fz = iz < 0 ? 24 : 0;
  let hit = null, first = 0, group = 0x80000000; stack.length = 0;
  for (;;) {
    let leaf = 0, leaves = 0;
    if (group > 0xffffff) {
      const bit = 31 - Math.clz32(group), inner = group & 255; group = (group & ~(1 << bit)) >>> 0; if (group > 0xffffff) stack.push(first, group);
      const slot = bit - 24 ^ octant, w = (first + popcount(inner & ~(-1 << slot))) * 20, b = w * 4;
      const sx = 2 ** signed[b + 12] * ix, sy = 2 ** signed[b + 13] * iy, sz = 2 ** signed[b + 14] * iz, px = (origins[w] - ox) * ix, py = (origins[w + 1] - oy) * iy, pz = (origins[w + 2] - oz) * iz; let hits = 0;
      for (let s = 0; s < 8; s++) {
        const info = bytes[b + 24 + s]; if (!info) continue;
        const enter = Math.max(bytes[b + 32 + fx + s] * sx + px, bytes[b + 40 + fy + s] * sy + py, bytes[b + 48 + fz + s] * sz + pz, tMin), leave = Math.min(bytes[b + 56 - fx + s] * sx + px, bytes[b + 64 - fy + s] * sy + py, bytes[b + 72 - fz + s] * sz + pz, tMax) * AIR;
        if (enter <= leave) hits |= info >> 5 << ((info ^ (bytes[b + 15] >> s & 1 ? octant : 0)) & 31);
      }
      first = nodes[w + 4] & 0x1fffffff; group = (hits & 0xff000000 | bytes[b + 15]) >>> 0; leaf = nodes[w + 5]; leaves = hits & 0xffffff;
    }
    for (; leaves; leaves &= leaves - 1) {
      const place = leaf + 31 - Math.clz32(leaves & -leaves), o = place * 12;
      const ax = corners[o] - ox, ay = corners[o + 1] - oy, az = corners[o + 2] - oz, bx = corners[o + 4] - ox, by = corners[o + 5] - oy, bz = corners[o + 6] - oz, cx = corners[o + 8] - ox, cy = corners[o + 9] - oy, cz = corners[o + 10] - oz;
      // Watertight as in the shader: corners seen along the ray, products compared instead of subtracted
      const a0 = ax * xx + ay * xy + az * xz, a1 = ax * yx + ay * yy + az * yz, b0 = bx * xx + by * xy + bz * xz, b1 = bx * yx + by * yy + bz * yz, c0 = cx * xx + cy * xy + cz * xz, c1 = cx * yx + cy * yy + cz * yz;
      const p = c0 * b1, q = c1 * b0, r = a0 * c1, s = a1 * c0, m = b0 * a1, n = b1 * a0; if (!(p >= q && r >= s && m >= n || p <= q && r <= s && m <= n)) continue;
      const wa = p - q, wb = r - s, wc = m - n, det = wa + wb + wc; if (det === 0) continue;
      const t = (wa * (ax * dx + ay * dy + az * dz) + wb * (bx * dx + by * dy + bz * dz) + wc * (cx * dx + cy * dy + cz * dz)) / (det * square);
      if (t > tMin && t < tMax) { tMax = t; hit = { t, u: wb / det, v: wc / det, triangle: triangles[o + 3] }; }
    }
    if (group <= 0xffffff) { if (!stack.length) return hit; group = stack.pop(); first = stack.pop(); }
  }
}
