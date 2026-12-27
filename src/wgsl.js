import { INSTANCE_TAG } from './build.js';
import { nearestWGSL } from './nearest.js';

/**
 * The traversal as WGSL text: bindings, `BvhRay`, `BvhHit`, `bvhClosest`, `bvhAny`, `bvhNearest`, `bvhNormal` and
 * `bvhPoint`.
 *
 * A stack entry is two words: number of the first child, and the hit slots in the upper 8 bits with the inner mask in
 * the lower 8. Whole groups of siblings go onto the stack at once, which keeps it as short as the tree is deep. Triangles
 * are tested right away and never wait there.
 *
 * `bvhClosest` visits children roughly front to back. For `bvhAny` it does not matter which hit comes first, so it goes
 * for the largest child, where there most likely is one. The builder left its slot in the upper 3 bits beside the
 * number of the first child, see docs/format.md. Among instances near ones first stays the better guess.
 *
 * All loops count, although none needs a count: around a loop whose end the browser cannot see it puts a guard of its own,
 * and that costs more than counting. The numbers are out of reach, a node has 24 bits for its triangles.
 */
export function traversalWGSL({ group = 0, binding = 0, prefix = 'bvh', instances = false, stack = 24, cull = 'none', accept = '', watertight = true } = {}) {
  if (!/^[a-z][A-Za-z0-9]*$/.test(prefix)) throw new RangeError('prefix must be a lower case identifier');
  if (!['none', 'back', 'front'].includes(cull)) throw new RangeError("cull must be 'none', 'back' or 'front'");
  const facing = { none: 'det != 0.0', back: 'det > 0.0', front: 'det < 0.0' }[cull];
  const mask = instances ? ', mask: u32' : '';

  /**
   * Watertight: corners projected along the ray, then on which side of each edge it passes. Two triangles that share
   * an edge multiply the same numbers there and compare them the other way round, so one of the two always takes the
   * ray. Compared, not subtracted: a compiler may fuse a product with a subtraction, and then the sign can be wrong.
   */
  const test = watertight ? `
  // Two axes across the ray. Their lengths do not matter, only that neither gets close to zero
  let shrink = inverseSqrt(dot(ray.direction, ray.direction));
  let along = ray.direction * shrink;
  let across = select(vec3f(0.0, -along.z, along.y), vec3f(-along.y, along.x, 0.0), abs(along.x) > abs(along.z));
  let upward = cross(along, across);
  let c0 = bitcast<vec3f>(bvhTriangles[index * 3u].xyz) - ray.origin;
  let c1 = bitcast<vec3f>(bvhTriangles[index * 3u + 1u].xyz) - ray.origin;
  let c2 = bitcast<vec3f>(bvhTriangles[index * 3u + 2u].xyz) - ray.origin;
  let x = vec3f(dot(c0, across), dot(c1, across), dot(c2, across));
  let y = vec3f(dot(c0, upward), dot(c1, upward), dot(c2, upward));
  let left = x.zxy * y.yzx;
  let right = y.zxy * x.yzx;
  let within = all(left >= right) || all(left <= right);
  let weights = left - right;
  let det = weights.x + weights.y + weights.z;
  let scale = 1.0 / det;
  let t = dot(weights, vec3f(dot(c0, along), dot(c1, along), dot(c2, along))) * scale * shrink;
  let u = weights.y * scale;
  let v = weights.z * scale;` : `
  // Moeller and Trumbore 1997
  let corner = bitcast<vec3f>(bvhTriangles[index * 3u].xyz);
  let edge1 = bitcast<vec3f>(bvhTriangles[index * 3u + 1u].xyz) - corner;
  let edge2 = bitcast<vec3f>(bvhTriangles[index * 3u + 2u].xyz) - corner;
  let p = cross(ray.direction, edge2);
  let det = dot(edge1, p);
  let scale = 1.0 / det;
  let s = ray.origin - corner;
  let q = cross(s, edge1);
  let t = dot(edge2, q) * scale;
  let u = dot(s, p) * scale;
  let v = dot(ray.direction, q) * scale;
  let within = u >= 0.0 && v >= 0.0 && u + v <= 1.0;`;

  const walk = any => {
    return /* wgsl */`
  var stack: array<vec2u, ${stack}>;
  var height = 0u;
  var nodes = vec2u(0u, 0x80000000u);
  var leaves = vec2u(0u);
  ${instances ? 'let world = bvhLocal(ray.origin, ray.direction);\n  var local = world;' : 'var local = bvhLocal(ray.origin, ray.direction);'}${instances ? `
  var inside = false;
  var base = 0u;
  var instance = 0u;
  var place = 0u;` : ''}${any ? '\n  let tMax = ray.tMax;' : '\n  var tMax = ray.tMax;'}
  for (var visits = 0u; visits < 0xffffffffu; visits++) {
    if (nodes.y > 0x00ffffffu) {
      let bit = firstLeadingBit(nodes.y);
      let inner = nodes.y & 255u;
      nodes.y &= ~(1u << bit);
      if (nodes.y > 0x00ffffffu) { stack[height] = nodes; height++; }
      let slot = (bit - 24u) ^ ${any ? '(nodes.x >> 29u)' : 'local.octant'};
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
          local = bvhLocal(
            vec3f(dot(x.xyz, ray.origin) + x.w, dot(y.xyz, ray.origin) + y.w, dot(z.xyz, ray.origin) + z.w),
            vec3f(dot(x.xyz, ray.direction), dot(y.xyz, ray.direction), dot(z.xyz, ray.direction)));
          inside = true;
          base = height;
          instance = n0.z;
          place = at;
          nodes = vec2u(n0.y, 0x80000000u);
          continue;
        }
      } else {` : ''}${any ? `
      let turn = ${instances ? 'select(local.octant, n1.x >> 29u, inside)' : 'n1.x >> 29u'};` : ''}
      let hits = bvhNode(n0, n1, n2, n3, bvhNodes[at + 4u], local.origin, local.inverse, ${any ? 'turn' : 'local.octant'}, ray.tMin, tMax);
      nodes = vec2u(${any && instances ? '(n1.x & 0x1fffffffu) | (turn << 29u)' : 'n1.x'}, (hits & 0xff000000u) | (n0.w >> 24u));
      leaves = vec2u(n1.y, hits & 0x00ffffffu);${instances ? `
      }` : ''}
    }
    for (var tests = 0u; tests < 24u; tests++) {
      if (leaves.y == 0u) { break; }
      let bit = firstTrailingBit(leaves.y);
      leaves.y &= leaves.y - 1u;
      let at = leaves.x + bit;
      let found = bvhTriangle(local, at);
      if (found.x > ray.tMin && found.x < tMax${accept ? ` && ${accept}(bvhTriangles[at * 3u].w, ${instances ? 'instance' : '0u'}, found.y, found.z)` : ''}) {
        ${any ? 'return true;' : `tMax = found.x;
        hit = BvhHit(tMax, found.y, found.z, 0u, ${instances ? 'instance' : '0u'}, at, ${instances ? 'place' : '0u'});`}
      }
    }
    if (nodes.y <= 0x00ffffffu) {${instances ? `
      if (inside && height == base) {
        inside = false;
        local = world;
      }` : ''}
      if (height == 0u) { break; }
      height--;
      nodes = stack[height];
    }
  }`;
  };

  // Slots 0 to 3 stand in the first word of each pair, 4 to 7 in the second
  const four = (low, high, info) => /* wgsl */`{
    let x0 = vec4f(unpack4xU8(select(n2.${low}, n3.${high}, back.x)));
    let x1 = vec4f(unpack4xU8(select(n3.${high}, n2.${low}, back.x)));
    let y0 = vec4f(unpack4xU8(select(n2.${high}, n4.${low}, back.y)));
    let y1 = vec4f(unpack4xU8(select(n4.${low}, n2.${high}, back.y)));
    let z0 = vec4f(unpack4xU8(select(n3.${low}, n4.${high}, back.z)));
    let z1 = vec4f(unpack4xU8(select(n4.${high}, n3.${low}, back.z)));
    let enter = max(max(x0 * scale.x + shift.x, y0 * scale.y + shift.y), max(z0 * scale.z + shift.z, vec4f(tMin)));
    let leave = ${watertight ? '1.0000005 * ' : ''}min(min(x1 * scale.x + shift.x, y1 * scale.y + shift.y), min(z1 * scale.z + shift.z, vec4f(tMax)));
    let info = n1.${info};
    // Inner nodes carry 24 + slot, the octant turns that into the order of the visit. For all four in one word
    let turned = info ^ (((info & (info << 1u) & 0x10101010u) >> 4u) * octant);
    let found = select(vec4u(0u), ((vec4u(info) >> vec4u(5u, 13u, 21u, 29u)) & vec4u(7u)) << ((vec4u(turned) >> vec4u(0u, 8u, 16u, 24u)) & vec4u(31u)), enter <= leave);
    hits |= found.x | found.y | found.z | found.w;
  }`;

  const text = /* wgsl */`
struct BvhRay { origin: vec3f, tMin: f32, direction: vec3f, tMax: f32 }
/// t along the ray, u and v weights of the second and third corner, triangle and instance as numbered by you.
/// place and instancePlace are positions in the buffers. Nothing hit: triangle is BVH_MISS and t is tMax.
struct BvhHit { t: f32, u: f32, v: f32, triangle: u32, instance: u32, place: u32, instancePlace: u32 }
const BVH_MISS = 0xffffffffu;
@group(${group}) @binding(${binding}) var<storage, read> bvhNodes: array<vec4u>;
@group(${group}) @binding(${binding + 1}) var<storage, read> bvhTriangles: array<vec4u>;

/// The ray as the tree at hand sees it, with everything that stays the same for all its nodes and triangles.
struct BvhLocal { origin: vec3f, octant: u32, direction: vec3f, inverse: vec3f }
fn bvhLocal(origin: vec3f, direction: vec3f) -> BvhLocal {
  let inverse = 1.0 / select(direction, vec3f(1e-18), abs(direction) < vec3f(1e-18));
  return BvhLocal(origin, 7u - (select(0u, 4u, direction.x < 0.0) | select(0u, 2u, direction.y < 0.0) | select(0u, 1u, direction.z < 0.0)), direction, inverse);
}

/// t, and the weights of the second and third corner. t is -1e30 if the ray passes by.
fn bvhTriangle(ray: BvhLocal, index: u32) -> vec3f {${test}
  return select(vec3f(-1e30, 0.0, 0.0), vec3f(t, u, v), within && ${facing});
}

/// Steps of the grid of a node, 2 to the power of three signed bytes. Put together from bits: exp2 may round, and takes longer.
fn bvhSteps(exponents: u32) -> vec3f {
  return bitcast<vec3f>(((vec3u(exponents, exponents >> 8u, exponents >> 16u) + vec3u(127u)) & vec3u(255u)) << vec3u(23u));
}

/// Eight boxes at once. Result: slots of inner nodes in the upper 8 bits in the order of the visit, primitives below.
fn bvhNode(n0: vec4u, n1: vec4u, n2: vec4u, n3: vec4u, n4: vec4u, origin: vec3f, inverse: vec3f, octant: u32, tMin: f32, tMax: f32) -> u32 {
  let scale = bvhSteps(n0.w) * inverse;
  let shift = (bitcast<vec3f>(n0.xyz) - origin) * inverse;
  let back = inverse < vec3f(0.0);
  var hits = 0u;
  ${four('x', 'z', 'z')}
  ${four('y', 'w', 'w')}
  return hits;
}

/// Nearest triangle between tMin and tMax.
fn bvhClosest(ray: BvhRay${mask}) -> BvhHit {
  var hit = BvhHit(ray.tMax, 0.0, 0.0, BVH_MISS, BVH_MISS, 0u, 0u);${walk(false)}
  if (hit.t < ray.tMax) { hit.triangle = bvhTriangles[hit.place * 3u].w; }
  return hit;
}

/// Is there any triangle between tMin and tMax? For shadows, stops at the first one found.
fn bvhAny(ray: BvhRay${mask}) -> bool {${walk(true)}
  return false;
}

/// Unit normal of the triangle that was hit, on the side from which its corners run counterclockwise.
fn bvhNormal(hit: BvhHit) -> vec3f {
  let corner = bitcast<vec3f>(bvhTriangles[hit.place * 3u].xyz);
  let n = cross(bitcast<vec3f>(bvhTriangles[hit.place * 3u + 1u].xyz) - corner, bitcast<vec3f>(bvhTriangles[hit.place * 3u + 2u].xyz) - corner);${instances ? `
  let x = bitcast<vec3f>(bvhNodes[hit.instancePlace + 1u].xyz);
  let y = bitcast<vec3f>(bvhNodes[hit.instancePlace + 2u].xyz);
  let z = bitcast<vec3f>(bvhNodes[hit.instancePlace + 3u].xyz);
  return normalize(x * n.x + y * n.y + z * n.z);` : `
  return normalize(n);`}
}

/// The place of the hit in the world. More precise than walking along the ray, and the point bvhNearest found.
fn bvhPoint(hit: BvhHit) -> vec3f {
  let point = bitcast<vec3f>(bvhTriangles[hit.place * 3u].xyz) * (1.0 - hit.u - hit.v) + bitcast<vec3f>(bvhTriangles[hit.place * 3u + 1u].xyz) * hit.u + bitcast<vec3f>(bvhTriangles[hit.place * 3u + 2u].xyz) * hit.v;${instances ? `
  let x = bitcast<vec4f>(bvhNodes[hit.instancePlace + 1u]);
  let y = bitcast<vec4f>(bvhNodes[hit.instancePlace + 2u]);
  let z = bitcast<vec4f>(bvhNodes[hit.instancePlace + 3u]);
  return bvhToWorld(x.xyz, y.xyz, z.xyz) * (point - vec3f(x.w, y.w, z.w));` : `
  return point;`}
}${instances ? `
/// The way back from the mesh into the world, without the shift, from the rows of the way there.
fn bvhToWorld(x: vec3f, y: vec3f, z: vec3f) -> mat3x3f {
  let a = cross(y, z);
  return mat3x3f(a, cross(z, x), cross(x, y)) * (1.0 / dot(x, a));
}` : ''}
${nearestWGSL({ instances, mask, stack })}`;
  const capital = prefix[0].toUpperCase() + prefix.slice(1);
  return prefix === 'bvh' ? text : text.replaceAll('BVH_', prefix.toUpperCase() + '_').replaceAll('Bvh', capital).replaceAll('bvh', prefix);
}
