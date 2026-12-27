/**
 * Long thin triangles that lie askew, struts say, fill next to nothing of their boxes, and every ray through that empty
 * room tests them for nothing. Here such a triangle is cut along its length into pieces with boxes of their own. Only the
 * boxes are cut: every piece stands for the whole triangle, so rays hit what they hit before, after fewer tests.
 */

/** A box is worth cutting from this many times the area of its triangle on. A right triangle in the plane of two axes has 2, one of equal sides that lies askew 3.5. */
const EMPTY = 4;
const MOST = 16;

/**
 * In: the boxes of `meshBounds`. Out: the same with about `more` times as many entries added, the triangles whose boxes
 * waste the most cut into the most pieces. `ids` names the triangle of each piece.
 */
export function cutTriangles({ positions, indices, stride = 3, offset = 0 }, { bounds, ids, count }, more) {
  const P = new Float64Array(9), corners = i => { for (let c = 0; c < 3; c++) { const v = offset + stride * (indices ? indices[ids[i] * 3 + c] : ids[i] * 3 + c); P[c * 3] = positions[v]; P[c * 3 + 1] = positions[v + 1]; P[c * 3 + 2] = positions[v + 2]; } };
  // Cut into n pieces, the boxes of a strut have an nth of the area together with each other. So the root of the area says how many it takes to make all pieces alike
  const weight = new Float32Array(count), bits = new Uint32Array(weight.buffer), found = new Uint32Array(8192), sum = new Float64Array(8192); let largest = 0;
  for (let i = 0, o = 0; i < count; i++, o += 6) {
    corners(i); const x = bounds[o + 3] - bounds[o], y = bounds[o + 4] - bounds[o + 1], z = bounds[o + 5] - bounds[o + 2], box = x * y + y * z + z * x, ax = P[3] - P[0], ay = P[4] - P[1], az = P[5] - P[2], bx = P[6] - P[0], by = P[7] - P[1], bz = P[8] - P[2];
    if (box <= EMPTY / 2 * Math.hypot(ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx)) continue; weight[i] = Math.sqrt(box); if (!weight[i]) continue; const k = bits[i] >>> 18; found[k]++; sum[k] += weight[i]; if (weight[i] > largest) largest = weight[i];
  }
  if (!largest) return { bounds, ids, count };
  const cuts = (w, scale) => Math.min(MOST - 1, Math.floor(w * scale)), added = scale => { let n = 0; for (let k = 0; k < 8192; k++) if (found[k]) n += found[k] * cuts(sum[k] / found[k], scale); return n; };
  // How finely to cut. Reckoned with 32 groups of sizes per octave, so the number of entries is met to about a hundredth
  let low = 0, high = 1 / largest; for (let i = 0; i < 50 && added(high) <= more * count; i++) { low = high; high *= 2; }
  for (let i = 0; i < 20; i++) { const middle = (low + high) / 2; if (added(middle) > more * count) high = middle; else low = middle; }
  let total = count; for (let i = 0; i < count; i++) if (weight[i]) total += cuts(weight[i], low); if (total === count) return { bounds, ids, count };

  const boxes = new Float32Array(total * 6), names = new Uint32Array(total), least = new Float64Array(3), most = new Float64Array(3); let at = 0;
  const add = (p, q, t) => { for (let k = 0; k < 3; k++) { const x = P[p + k] + (P[q + k] - P[p + k]) * t; if (x < least[k]) least[k] = x; if (x > most[k]) most[k] = x; } };
  for (let i = 0, b = 0; i < count; i++, b += 6) {
    const n = weight[i] ? 1 + cuts(weight[i], low) : 1; if (n === 1) { for (let k = 0; k < 6; k++) boxes[at * 6 + k] = bounds[b + k]; names[at++] = ids[i]; continue; }
    corners(i); let axis = 0; for (let k = 1; k < 3; k++) if (bounds[b + 3 + k] - bounds[b + k] > bounds[b + 3 + axis] - bounds[b + axis]) axis = k; const start = bounds[b + axis], step = (bounds[b + 3 + axis] - start) / n;
    for (let j = 0; j < n; j++, at++) {
      // What lies between two planes: the corners there, and where the edges cross the planes
      const from = start + step * j, to = start + step * (j + 1); least.fill(Infinity); most.fill(-Infinity);
      for (let p = 0; p < 9; p += 3) { const q = (p + 3) % 9, x = P[p + axis], y = P[q + axis]; if (x >= from && x <= to) add(p, p, 0); if (x < from !== y < from) add(p, q, (from - x) / (y - x)); if (x < to !== y < to) add(p, q, (to - x) / (y - x)); }
      // A hair wider than that, or rounding to 32 bits could open the seam between two pieces. Never wider than the whole
      for (let k = 0; k < 3; k++) { const low = bounds[b + k], high = bounds[b + 3 + k], air = Math.max(Math.abs(low), Math.abs(high)) * 2 ** -21; boxes[at * 6 + k] = Math.max(low, least[k] - air); boxes[at * 6 + 3 + k] = Math.min(high, most[k] + air); } names[at] = ids[i];
    }
  }
  return { bounds: boxes, ids: names, count: total };
}
