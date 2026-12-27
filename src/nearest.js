import { INSTANCE_TAG } from './build.js';

const stack = [];

/** Weights of the second and third corner for the point of a triangle nearest to the origin, and the square of its distance. */
function nearestOnTriangle(a, b, c, out) {
  const dot = (p, q) => p[0] * q[0] + p[1] * q[1] + p[2] * q[2], minus = (p, q) => [p[0] - q[0], p[1] - q[1], p[2] - q[2]], cross = (p, q) => [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]];
  const e = minus(b, a), f = minus(c, a), n = cross(e, f), area = dot(n, n), v = dot(cross(a, e), n) / area, u = dot(cross(f, a), n) / area;
  if (u >= 0 && v >= 0 && u + v <= 1) { const d = dot(a, n); out[0] = d * d / area; out[1] = u; out[2] = v; return; }
  out[0] = Infinity;
  const edge = (p, d, u, v, du, dv) => { const t = Math.min(1, Math.max(0, -dot(p, d) / dot(d, d))) || 0, q = [p[0] + d[0] * t, p[1] + d[1] * t, p[2] + d[2] * t], s = dot(q, q); if (s < out[0]) { out[0] = s; out[1] = u + du * t; out[2] = v + dv * t; } };
  edge(a, e, 0, 0, 1, 0); edge(a, f, 0, 0, 0, 1); edge(b, minus(c, b), 1, 0, -1, 1);
}

/**
 * The point of a mesh nearest to `point`, on the processor. Returns `{ distance, point, u, v, triangle }`, or null if
 * nothing is within `reach`.
 */
export function nearestPoint(mesh, point, reach = Infinity) {
  if (!mesh.triangleCount) return null;
  const { nodes, triangles } = mesh, bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.length), origins = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length), corners = new Float32Array(triangles.buffer, triangles.byteOffset, triangles.length);
  const found = [0, 0, 0], corner = o => [corners[o] - point[0], corners[o + 1] - point[1], corners[o + 2] - point[2]]; let limit = reach * reach, best = null; stack.length = 0; stack.push({ node: 0, square: 0 });
  while (stack.length) {
    const { node, square } = stack.pop(); if (square >= limit) continue; const w = node * 20, b = w * 4, near = []; let child = nodes[w + 4] & 0x1fffffff;
    for (let s = 0; s < 8; s++) {
      const info = bytes[b + 24 + s]; if (!info) continue; const inner = bytes[b + 15] >> s & 1, next = child; child += inner; let d = 0;
      for (let k = 0; k < 3; k++) { const step = 2 ** signed[b + 12 + k], low = origins[w + k] + step * bytes[b + 32 + k * 8 + s] - point[k], high = origins[w + k] + step * bytes[b + 56 + k * 8 + s] - point[k], out = Math.max(low, -high, 0); d += out * out; }
      if (d >= limit) continue; if (inner) { near.push({ node: next, square: d }); continue; }
      for (let j = 0; j < 3; j++) if (info >> 5 + j & 1) { const place = nodes[w + 5] + (info & 31) + j, o = place * 12; nearestOnTriangle(corner(o), corner(o + 4), corner(o + 8), found); if (found[0] < limit) { limit = found[0]; best = { place, u: found[1], v: found[2] }; } }
    }
    near.sort((x, y) => y.square - x.square); stack.push(...near);
  }
  if (!best) return null; const { place, u, v } = best, o = place * 12;
  return { distance: Math.sqrt(limit), point: [0, 1, 2].map(k => corners[o + k] * (1 - u - v) + corners[o + 4 + k] * u + corners[o + 8 + k] * v), u, v, triangle: triangles[o + 3] };
}

/**
 * The same as WGSL, `bvhNearest`. Part of `traversalWGSL`, which declares the bindings and `BvhHit`.
 *
 * With instances everything is measured in the world, however they are stretched. Triangles are taken there before the
 * test. Boxes stay where they are: along no direction does the way into the mesh lengthen a distance by more than the
 * largest singular value of its matrix, so that much farther the search looks in there.
 */
export const nearestWGSL = ({ instances, mask, stack }) => /* wgsl */`
struct BvhNear { square: f32, u: f32, v: f32 }
/// Nearest point on a triangle to the origin, as weights of the second and third corner.
fn bvhTriangleNear(a: vec3f, b: vec3f, c: vec3f) -> BvhNear {
  let e = b - a;
  let f = c - a;
  let g = c - b;
  let n = cross(e, f);
  let area = dot(n, n);
  let v = dot(cross(a, e), n) / area;
  let u = dot(cross(f, a), n) / area;
  if (area > 0.0 && u >= 0.0 && v >= 0.0 && u + v <= 1.0) { let d = dot(a, n); return BvhNear(d * d / area, u, v); }
  let along = clamp(vec3f(-dot(a, e), -dot(a, f), -dot(b, g)) / max(vec3f(dot(e, e), dot(f, f), dot(g, g)), vec3f(1e-37)), vec3f(0.0), vec3f(1.0));
  let p = a + e * along.x;
  let q = a + f * along.y;
  let r = b + g * along.z;
  let squares = vec3f(dot(p, p), dot(q, q), dot(r, r));
  if (squares.x <= squares.y && squares.x <= squares.z) { return BvhNear(squares.x, along.x, 0.0); }
  if (squares.y <= squares.z) { return BvhNear(squares.y, 0.0, along.y); }
  return BvhNear(squares.z, 1.0 - along.z, along.z);
}

/// Squares of the distances from a point to four boxes.
fn bvhFourNear(x0: u32, x1: u32, y0: u32, y1: u32, z0: u32, z1: u32, scale: vec3f, shift: vec3f) -> vec4f {
  let x = max(max(vec4f(unpack4xU8(x0)) * scale.x + shift.x, -(vec4f(unpack4xU8(x1)) * scale.x + shift.x)), vec4f(0.0));
  let y = max(max(vec4f(unpack4xU8(y0)) * scale.y + shift.y, -(vec4f(unpack4xU8(y1)) * scale.y + shift.y)), vec4f(0.0));
  let z = max(max(vec4f(unpack4xU8(z0)) * scale.z + shift.z, -(vec4f(unpack4xU8(z1)) * scale.z + shift.z)), vec4f(0.0));
  return x * x + y * y + z * z;
}
/// Which children of a node are within the limit, as from bvhNode, and in the second word 7 ^ slot of the nearest inner one.
fn bvhNodeNear(n0: vec4u, n1: vec4u, n2: vec4u, n3: vec4u, n4: vec4u, point: vec3f, limit: f32) -> vec2u {
  let scale = bvhSteps(n0.w);
  let shift = bitcast<vec3f>(n0.xyz) - point;
  let a = bvhFourNear(n2.x, n3.z, n2.z, n4.x, n3.x, n4.z, scale, shift);
  let b = bvhFourNear(n2.y, n3.w, n2.w, n4.y, n3.y, n4.w, scale, shift);
  let slots = vec4u(1u, 2u, 4u, 8u);
  let innerA = select(vec4f(1e38), a, (vec4u(n0.w >> 24u) & slots) != vec4u(0u));
  let innerB = select(vec4f(1e38), b, (vec4u(n0.w >> 28u) & slots) != vec4u(0u));
  let four = min(innerA, innerB);
  let least = vec4f(min(min(four.x, four.y), min(four.z, four.w)));
  let first = select(vec4u(0u), slots, innerA == least) | select(vec4u(0u), slots << vec4u(4u), innerB == least);
  let turn = 7u ^ (firstTrailingBit(first.x | first.y | first.z | first.w) & 7u);
  let info = n1.zw;
  let turned = info ^ (((info & (info << vec2u(1u)) & vec2u(0x10101010u)) >> vec2u(4u)) * turn);
  let count = vec4u(5u, 13u, 21u, 29u);
  let place = vec4u(0u, 8u, 16u, 24u);
  let found = select(vec4u(0u), ((vec4u(info.x) >> count) & vec4u(7u)) << ((vec4u(turned.x) >> place) & vec4u(31u)), a < vec4f(limit)) | select(vec4u(0u), ((vec4u(info.y) >> count) & vec4u(7u)) << ((vec4u(turned.y) >> place) & vec4u(31u)), b < vec4f(limit));
  return vec2u(found.x | found.y | found.z | found.w, turn);
}

/// Nearest point on any triangle within reach, whichever side it shows. hit.t is the distance, bvhPoint(hit) the point.
fn bvhNearest(point: vec3f, reach: f32${mask}) -> BvhHit {
  var hit = BvhHit(reach, 0.0, 0.0, BVH_MISS, BVH_MISS, 0u, 0u);
  let farthest = min(reach, 1e18);
  var limit = farthest * farthest;
  var stack: array<vec2u, ${stack}>;
  var height = 0u;
  var nodes = vec2u(0u, 0x80000000u);
  var leaves = vec2u(0u);
  var local = point;${instances ? `
  var toWorld = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);
  var stretch = 1.0;
  var inside = false;
  var base = 0u;
  var instance = 0u;
  var place = 0u;` : ''}
  for (var visits = 0u; visits < 0xffffffffu; visits++) {
    if (nodes.y > 0x00ffffffu) {
      let bit = firstLeadingBit(nodes.y);
      let inner = nodes.y & 255u;
      nodes.y &= ~(1u << bit);
      if (nodes.y > 0x00ffffffu) { stack[height] = nodes; height++; }
      let slot = (bit - 24u) ^ (nodes.x >> 29u);
      let at = ((nodes.x & 0x1fffffffu) + countOneBits(inner & ~(0xffffffffu << slot))) * 5u;
      let n0 = bvhNodes[at];
      let n1 = bvhNodes[at + 1u];
      let n2 = bvhNodes[at + 2u];
      let n3 = bvhNodes[at + 3u];${instances ? `
      if (n0.x == ${INSTANCE_TAG}u) {
        nodes.y = 0u;
        if ((n0.w & mask) != 0u) {
          let x = bitcast<vec4f>(n1);
          let y = bitcast<vec4f>(n2);
          let z = bitcast<vec4f>(n3);
          local = vec3f(dot(x.xyz, point) + x.w, dot(y.xyz, point) + y.w, dot(z.xyz, point) + z.w);
          toWorld = bvhToWorld(x.xyz, y.xyz, z.xyz);
          // No eigenvalue of a symmetric matrix is larger than the largest sum of a row. Exact without stretching
          let xy = abs(dot(x.xyz, y.xyz));
          let yz = abs(dot(y.xyz, z.xyz));
          let zx = abs(dot(z.xyz, x.xyz));
          stretch = max(max(dot(x.xyz, x.xyz) + xy + zx, dot(y.xyz, y.xyz) + xy + yz), dot(z.xyz, z.xyz) + yz + zx) * 1.00001;
          inside = true;
          base = height;
          instance = n0.z;
          place = at;
          nodes = vec2u(n0.y, 0x80000000u);
          continue;
        }
      } else {` : ''}
      let near = bvhNodeNear(n0, n1, n2, n3, bvhNodes[at + 4u], local, limit${instances ? ' * stretch' : ''});
      nodes = vec2u((n1.x & 0x1fffffffu) | (near.y << 29u), (near.x & 0xff000000u) | (n0.w >> 24u));
      leaves = vec2u(n1.y, near.x & 0x00ffffffu);${instances ? `
      }` : ''}
    }
    for (var tests = 0u; tests < 24u; tests++) {
      if (leaves.y == 0u) { break; }
      let at = leaves.x + firstTrailingBit(leaves.y);
      leaves.y &= leaves.y - 1u;
      let a = bitcast<vec3f>(bvhTriangles[at * 3u].xyz) - local;
      let b = bitcast<vec3f>(bvhTriangles[at * 3u + 1u].xyz) - local;
      let c = bitcast<vec3f>(bvhTriangles[at * 3u + 2u].xyz) - local;
      let near = bvhTriangleNear(${instances ? 'toWorld * a, toWorld * b, toWorld * c' : 'a, b, c'});
      if (near.square < limit) {
        limit = near.square;
        hit = BvhHit(0.0, near.u, near.v, bvhTriangles[at * 3u].w, ${instances ? 'instance' : '0u'}, at, ${instances ? 'place' : '0u'});
      }
    }
    if (nodes.y <= 0x00ffffffu) {${instances ? `
      if (inside && height == base) {
        inside = false;
        local = point;
        stretch = 1.0;
      }` : ''}
      if (height == 0u) { break; }
      height--;
      nodes = stack[height];
    }
  }
  if (hit.triangle != BVH_MISS) { hit.t = sqrt(limit); }
  return hit;
}
`;
