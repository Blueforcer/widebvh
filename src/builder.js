/**
 * The builder on the graphics card, for geometry that changes every frame and never leaves it.
 *
 * 1. Boxes of the triangles, and a Morton code for the middle of each.
 * 2. Radix sort by these codes, 6 bits at a time.
 * 3. Neighbours in that order grow together into a binary tree, always the two that make the smallest box (PLOC,
 *    Meister and Bittner 2018). Not over the whole list at once: blocks of 256 shrink to exactly a quarter inside one
 *    workgroup, then the borders move by half a block. So every size is known before the first step, nothing has to be
 *    counted, compacted or read back. With every pair come the prices from `collapse` in kernel.js.
 * 4. From the root down, level by level, nodes with up to eight children, as `pack` writes them.
 *
 * Nothing but barriers inside a workgroup and the order of dispatches is relied on, so it runs wherever WebGPU does.
 */
import { levelsFor } from './scene.js';

/** ENTRIES: steps with parameters of their own that the largest mesh needs. MOST: triangles for which no level can ask for more workgroups than allowed. */
const BLOCK = 256, SHRINK = 4, RADIUS = 8, DIGITS = 64, DIGIT_BITS = 6, CODE_BITS = 30, STEP = 256, ENTRIES = 48, STATE = 16, MOST = 12e6;

const PARAMS = ['count', 'room', 'kind', 'stride', 'offset', 'root', 'first', 'levels', 'source', 'goal', 'size', 'shift', 'blocks', 'lead', 'base', 'cap', 'last'];
const COMMON = /* wgsl */`
struct Params { ${PARAMS.map(n => n + ': u32').join(', ')} }
@group(0) @binding(0) var<uniform> p: Params;
const CORNERS = 0u; const NODES = 6u; const PRIMITIVES = 7u; const BEGIN = 8u; const END = 9u; const LEVEL = 10u;`;

const LEVELS = COMMON + /* wgsl */`
@group(1) @binding(0) var<storage, read_write> state: array<atomic<u32>>;
@group(1) @binding(1) var<storage, read_write> next: array<u32>;

@compute @workgroup_size(1) fn reset() { for (var i = 0u; i < ${STATE}u; i++) { atomicStore(&state[i], 0u); } }

/// The nodes that were ordered during the last level are the next one.
@compute @workgroup_size(1) fn level() {
  let begin = atomicLoad(&state[END]);
  if (begin == 0u) { atomicStore(&state[NODES], 1u); }
  let end = atomicLoad(&state[NODES]);
  atomicStore(&state[BEGIN], begin); atomicStore(&state[END], end); atomicAdd(&state[LEVEL], 1u);
  next[0] = (end - begin + 63u) / 64u; next[1] = 1u; next[2] = 1u;
}`;

const BUILD = COMMON + /* wgsl */`
@group(1) @binding(0) var<storage, read> positions: array<f32>;
@group(1) @binding(1) var<storage, read> indices: array<u32>;
/// Boxes of the triangles, two each. Behind them the binary tree, four each: lowest corner and left child, highest corner
/// and right child, prices for 1 to 7 slots, plan.
@group(1) @binding(2) var<storage, read_write> tree: array<vec4u>;
/// Four lists: codes and triangles, and both again to sort into. Later the clusters, the nodes to do and the order.
@group(1) @binding(3) var<storage, read_write> lists: array<u32>;
@group(1) @binding(4) var<storage, read_write> table: array<u32>;
@group(1) @binding(5) var<storage, read_write> state: array<atomic<u32>>;
@group(1) @binding(6) var<storage, read_write> nodes: array<vec4u>;
@group(1) @binding(7) var<storage, read_write> triangles: array<vec4u>;
const LEAF = 0x80000000u;
const PRIMITIVE_COST = 0.5;

fn corner(i: u32) -> vec3f {
  var v = i;
  if (p.kind == 2u) { v = indices[i]; } else if (p.kind == 1u) { v = (indices[i >> 1u] >> ((i & 1u) * 16u)) & 0xffffu; }
  let at = p.offset + v * p.stride;
  return vec3f(positions[at], positions[at + 1u], positions[at + 2u]);
}

/// Neither infinite nor not a number. Compared as bits, since a compiler may take for granted that floats are numbers.
fn sound(v: vec3f) -> bool { return all((bitcast<vec3u>(v) & vec3u(0x7fffffffu)) <= vec3u(0x7cf0bdc2u)); }

/// Numbers that sort like the floats, 0 below all of them.
fn sortable(x: f32) -> u32 { let b = bitcast<u32>(x); return select(b | 0x80000000u, ~b, b > 0x7fffffffu); }
fn unsortable(k: u32) -> f32 { return bitcast<f32>(select(~k, k & 0x7fffffffu, k > 0x7fffffffu)); }
var<workgroup> reach: array<atomic<u32>, 6>;

@compute @workgroup_size(${BLOCK}) fn boxes(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32) {
  if (id.x < p.count) {
    let a = corner(id.x * 3u); let b = corner(id.x * 3u + 1u); let c = corner(id.x * 3u + 2u);
    let low = min(a, min(b, c)); let high = max(a, max(b, c)); let middle = low + high;
    // A corner that is no number hides its triangle, which must not spoil the boxes above it. The next step finds it a place
    if (!(sound(a) && sound(b) && sound(c))) { tree[id.x * 2u] = vec4u(0u, 0u, 0u, 1u); tree[id.x * 2u + 1u] = vec4u(0u); }
    else { tree[id.x * 2u] = vec4u(bitcast<vec3u>(low), 0u); tree[id.x * 2u + 1u] = vec4u(bitcast<vec3u>(high), 0u); for (var k = 0u; k < 3u; k++) { let s = sortable(middle[k]); atomicMax(&reach[k], ~s); atomicMax(&reach[k + 3u], s); } }
  }
  workgroupBarrier();
  if (l < 6u) { atomicMax(&state[CORNERS + l], atomicLoad(&reach[l])); }
}

/// Lowest middle of all, and one over the longest side of the box around the middles. The same for all axes, cells should
/// be cubes. One thread fetches it for the whole group.
var<workgroup> frame: vec4f;
fn fetchFrame(l: u32) -> vec4f {
  if (l == 0u) {
    let low = vec3f(unsortable(~atomicLoad(&state[0])), unsortable(~atomicLoad(&state[1])), unsortable(~atomicLoad(&state[2])));
    let e = vec3f(unsortable(atomicLoad(&state[3])), unsortable(atomicLoad(&state[4])), unsortable(atomicLoad(&state[5]))) - low;
    frame = vec4f(low, 1.0 / max(max(e.x, max(e.y, e.z)), 1e-30));
  }
  return workgroupUniformLoad(&frame);
}
fn spread(x: u32) -> u32 {
  var v = (x | (x << 16u)) & 0x030000ffu; v = (v | (v << 8u)) & 0x0300f00fu;
  v = (v | (v << 4u)) & 0x030c30c3u; return (v | (v << 2u)) & 0x09249249u;
}

@compute @workgroup_size(${BLOCK}) fn codes(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32) {
  let frame = fetchFrame(l); if (id.x >= p.count) { return; }
  if (tree[id.x * 2u].w == 1u && sound(frame.xyz)) { tree[id.x * 2u] = vec4u(bitcast<vec3u>(frame.xyz * 0.5), 0u); tree[id.x * 2u + 1u] = tree[id.x * 2u]; }
  let middle = bitcast<vec3f>(tree[id.x * 2u].xyz) + bitcast<vec3f>(tree[id.x * 2u + 1u].xyz);
  let cell = vec3u(clamp((middle - frame.xyz) * frame.w * 1024.0, vec3f(0.0), vec3f(1023.0)));
  lists[id.x] = (spread(cell.x) << 2u) | (spread(cell.y) << 1u) | spread(cell.z);
  lists[p.room + id.x] = id.x | LEAF;
}

// Sorting: how often each digit occurs in each block, sums over that, and every key knows its place

var<workgroup> tally: array<atomic<u32>, ${DIGITS}>;
@compute @workgroup_size(${BLOCK}) fn count(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) group: vec3u) {
  if (id.x < p.count) { atomicAdd(&tally[(lists[p.source + id.x] >> p.shift) & ${DIGITS - 1}u], 1u); }
  workgroupBarrier();
  if (l < ${DIGITS}u) { table[l * p.blocks + group.x] = atomicLoad(&tally[l]); }
}

var<workgroup> total: atomic<u32>;
@compute @workgroup_size(${BLOCK}) fn reduce(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) group: vec3u) {
  if (id.x < p.size) { atomicAdd(&total, table[p.source + id.x]); }
  workgroupBarrier();
  if (l == 0u) { table[p.goal + group.x] = atomicLoad(&total); }
}

/// Every entry becomes the sum of all before it.
var<workgroup> sums: array<u32, ${BLOCK}>;
@compute @workgroup_size(${BLOCK}) fn scan(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) group: vec3u) {
  var own = 0u; if (id.x < p.size) { own = table[p.source + id.x]; }
  sums[l] = own;
  for (var s = 0u; s < ${Math.log2(BLOCK)}u; s++) {
    workgroupBarrier();
    if (((l >> s) & 1u) == 1u) { sums[l] += sums[((l >> s) << s) - 1u]; }
  }
  var before = 0u; if (p.last == 0u) { before = table[p.goal + group.x]; }
  if (id.x < p.size) { table[p.source + id.x] = before + sums[l] - own; }
}

/// One bit for every key of the block under its digit. The ones before a key are those it has to let pass.
var<workgroup> seen: array<atomic<u32>, ${DIGITS * BLOCK / 32}>;
@compute @workgroup_size(${BLOCK}) fn scatter(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) l: u32, @builtin(workgroup_id) group: vec3u) {
  let here = id.x < p.count; var key = 0u; if (here) { key = lists[p.source + id.x]; }
  let digit = (key >> p.shift) & ${DIGITS - 1}u; let row = digit * ${BLOCK / 32}u; let word = l >> 5u; let bit = 1u << (l & 31u);
  if (here) { atomicOr(&seen[row + word], bit); }
  workgroupBarrier();
  if (here) {
    var at = table[digit * p.blocks + group.x] + countOneBits(atomicLoad(&seen[row + word]) & (bit - 1u));
    for (var w = 0u; w < word; w++) { at += countOneBits(atomicLoad(&seen[row + w])); }
    lists[p.goal + at] = key; lists[p.goal + p.room + at] = lists[p.source + p.room + id.x];
  }
}

// The binary tree. Plan: three bits each for how the node itself divides its eight slots between left and right, and how
// 2 to 7 slots of a parent are divided (0 if fewer do as well), then the size if it is a leaf, and the height

struct Cluster { low: vec3f, name: u32, high: vec3f, height: u32 }
fn planOf(name: u32) -> u32 { return tree[p.room * 2u + name * 4u + 3u].w; }
fn sizeOf(name: u32) -> u32 { if (name >= LEAF) { return 1u; } return (planOf(name) >> 21u) & 3u; }
fn cluster(name: u32) -> Cluster {
  if (name >= LEAF) { let at = (name & ~LEAF) * 2u; return Cluster(bitcast<vec3f>(tree[at].xyz), name, bitcast<vec3f>(tree[at + 1u].xyz), 0u); }
  let at = p.room * 2u + name * 4u; return Cluster(bitcast<vec3f>(tree[at].xyz), name, bitcast<vec3f>(tree[at + 1u].xyz), tree[at + 3u].w >> 23u);
}
fn area(low: vec3f, high: vec3f, unit: f32) -> f32 { let e = (high - low) * unit; return e.x * e.y + e.y * e.z + e.z * e.x; }
fn prices(c: Cluster, unit: f32) -> array<f32, 7> {
  if (c.name >= LEAF) { let x = area(c.low, c.high, unit) * PRIMITIVE_COST; return array<f32, 7>(x, x, x, x, x, x, x); }
  let at = p.room * 2u + c.name * 4u; let a = bitcast<vec4f>(tree[at + 2u]); let b = bitcast<vec3f>(tree[at + 3u].xyz);
  return array<f32, 7>(a.x, a.y, a.z, a.w, b.x, b.y, b.z);
}

fn join(a: Cluster, b: Cluster, name: u32, unit: f32) -> Cluster {
  let made = Cluster(min(a.low, b.low), name, max(a.high, b.high), max(a.height, b.height) + 1u);
  let left = prices(a, unit); let right = prices(b, unit); var price: array<f32, 7>; var plan = 1u; var pick = 0u; var best = left[0] + right[6];
  ${Array.from({ length: 6 }, (_, k) => `if (left[${k + 1}] + right[${5 - k}] < best) { best = left[${k + 1}] + right[${5 - k}]; plan = ${k + 2}u; }`).join('\n  ')}
  let own = area(made.low, made.high, unit); let some = sizeOf(a.name); let more = sizeOf(b.name); best += own;
  // Up to three triangles always are a leaf. That is nearly always the cheapest, and it limits the number of nodes
  if (some != 0u && more != 0u && some + more <= 3u) { best = own * f32(some + more) * PRIMITIVE_COST; plan |= (some + more) << 21u; }
  price[0] = best;
  ${Array.from({ length: 6 }, (_, j) => `pick = 0u;${Array.from({ length: j + 1 }, (_, k) => ` if (left[${k}] + right[${j - k}] < best) { best = left[${k}] + right[${j - k}]; pick = ${k + 1}u; }`).join('')} price[${j + 1}] = best; plan |= pick << ${3 * (j + 1)}u;`).join('\n  ')}
  let at = p.room * 2u + name * 4u;
  tree[at] = vec4u(bitcast<vec3u>(made.low), a.name); tree[at + 1u] = vec4u(bitcast<vec3u>(made.high), b.name);
  tree[at + 2u] = bitcast<vec4u>(vec4f(price[0], price[1], price[2], price[3]));
  tree[at + 3u] = vec4u(bitcast<vec3u>(vec3f(price[4], price[5], price[6])), plan | (made.height << 23u));
  return made;
}

var<workgroup> clusters: array<Cluster, ${BLOCK}>;
var<workgroup> partner: array<u32, ${BLOCK}>;
var<workgroup> pairs: array<atomic<u32>, ${BLOCK / 32}>;
var<workgroup> gone: array<atomic<u32>, ${BLOCK / 32}>;
var<workgroup> tallest: atomic<u32>;
var<workgroup> alive: u32;
fn pairsBefore(l: u32) -> u32 { var n = countOneBits(atomicLoad(&pairs[l >> 5u]) & ((1u << (l & 31u)) - 1u)); for (var w = 0u; w < (l >> 5u); w++) { n += countOneBits(atomicLoad(&pairs[w])); } return n; }
fn goneBefore(l: u32) -> u32 { var n = countOneBits(atomicLoad(&gone[l >> 5u]) & ((1u << (l & 31u)) - 1u)); for (var w = 0u; w < (l >> 5u); w++) { n += countOneBits(atomicLoad(&gone[w])); } return n; }

@compute @workgroup_size(${BLOCK}) fn merge(@builtin(local_invocation_index) l: u32, @builtin(workgroup_id) group: vec3u) {
  // Where this block begins, and what the ones before it leave over. They are all full, only the first may be a half
  let start = select(p.lead + (group.x - 1u) * ${BLOCK}u, 0u, group.x == 0u); let part = min(p.size, p.lead + group.x * ${BLOCK}u) - start;
  let put = select(p.lead / ${SHRINK}u + (group.x - 1u) * ${BLOCK / SHRINK}u, 0u, group.x == 0u); let goal = select((part + ${SHRINK - 1}u) / ${SHRINK}u, 1u, p.last == 1u);
  let unit = fetchFrame(l).w; var mine: Cluster;
  if (l < part) { mine = cluster(lists[p.source + start + l]); clusters[l] = mine; atomicMax(&tallest, mine.height); }
  if (l == 0u) { alive = part; }
  for (var round = 0u; ; round++) {
    let count = workgroupUniformLoad(&alive);
    if (count <= goal) { break; }
    if (l < ${BLOCK / 32}u) { atomicStore(&pairs[l], 0u); atomicStore(&gone[l], 0u); }
    var other = l;
    if (l < count) {
      if ((l ^ 1u) < count) { other = l ^ 1u; }
      // Neighbour with neighbour if the height has to do for the rest, or if nothing fits because a position is no number
      let need = 32u - countLeadingZeros((count + goal - 1u) / goal - 1u);
      if (atomicLoad(&tallest) + need < p.cap && round < 40u) {
        var best = 3e38;
        for (var j = max(l, ${RADIUS}u) - ${RADIUS}u; j <= min(l + ${RADIUS}u, count - 1u); j++) {
          if (j == l) { continue; }
          let d = area(min(mine.low, clusters[j].low), max(mine.high, clusters[j].high), unit);
          // Among equals the one with the closest number: then there always is a pair that wants each other
          if (d < best || (d == best && (l ^ j) < (l ^ other))) { best = d; other = j; }
        }
      }
      partner[l] = other;
    }
    workgroupBarrier();
    let agreed = l < count && other != l && partner[other] == l;
    if (agreed && l < other) { atomicOr(&pairs[l >> 5u], 1u << (l & 31u)); }
    workgroupBarrier();
    // Never more than to reach the goal exactly, the blocks after this one count on it
    let rank = pairsBefore(min(l, other)); let joins = agreed && rank < count - goal;
    if (joins && l > other) { atomicOr(&gone[l >> 5u], 1u << (l & 31u)); }
    if (joins && l < other) { mine = join(mine, clusters[other], p.base + start - put + part - count + rank, unit); atomicMax(&tallest, mine.height); }
    workgroupBarrier();
    if (l < count && !(joins && l > other)) { clusters[l - goneBefore(l)] = mine; }
    if (l == ${BLOCK - 1}u) { alive = count - goneBefore(l) - (atomicLoad(&gone[l >> 5u]) >> 31u); }
    storageBarrier(); workgroupBarrier();
    if (l < count) { mine = clusters[l]; }
  }
  if (l < goal) { lists[p.goal + put + l] = clusters[l].name; }
}

// Nodes with up to eight children

var<private> child: array<u32, 8>;
var<private> children: u32;
fn open(i: u32) { let at = p.room * 2u + child[i] * 4u; child[i] = tree[at].w; child[children] = tree[at + 1u].w; children++; }

/// The children that the prices ask for.
fn gather(name: u32) {
  let first = planOf(name) & 7u; var room: array<u32, 8>; child[0] = name; children = 1u; open(0u); room[0] = first; room[1] = 8u - first;
  for (var i = 0u; i < children; i++) {
    loop {
      if (room[i] < 2u || child[i] >= LEAF) { break; }
      let plan = planOf(child[i]); var s = room[i]; var k = 0u;
      while (s > 1u) { k = (plan >> (3u * (s - 1u))) & 7u; if (k != 0u) { break; } s--; }
      if (s < 2u) { break; }
      room[i] = k; room[children] = s - k; open(i);
    }
  }
}

@compute @workgroup_size(64) fn widen(@builtin(global_invocation_id) id: vec3u) {
  let at = atomicLoad(&state[BEGIN]) + id.x; if (at >= atomicLoad(&state[END])) { return; }
  let level = atomicLoad(&state[LEVEL]); children = 0u; var low = vec3f(0.0); var high = vec3f(0.0);
  var name = LEAF; if (level > 1u) { name = lists[at]; } else if (p.count > 1u) { name = p.count - 2u; }
  if (p.count > 0u) { let whole = cluster(name); low = whole.low; high = whole.high; }
  if (p.count == 1u) { child[0] = name; children = 1u; }
  if (p.count > 1u) {
    // As long as every child fits into the levels that are left, the prices decide. If not, three levels of the binary
    // tree become one. The height never is more than three times the levels, so that is always enough
    if ((planOf(name) >> 23u) - 1u <= 3u * (p.levels - level)) { gather(name); }
    else { child[0] = name; children = 1u; open(0u); for (var r = 0u; r < 2u; r++) { let n = children; for (var i = 0u; i < n; i++) { if (sizeOf(child[i]) == 0u) { open(i); } } } }
    for (var i = 0u; i < children && children < 4u; ) { if (sizeOf(child[i]) == 0u) { open(i); } else { i++; } }
  }

  var lows: array<vec3f, 8>; var highs: array<vec3f, 8>; var middles: array<vec3f, 8>; var sizes: array<u32, 8>; var inner = 0u; var primitives = 0u;
  for (var i = 0u; i < children; i++) {
    let c = cluster(child[i]); let n = sizeOf(child[i]); lows[i] = c.low; highs[i] = c.high; middles[i] = (c.low + c.high) - (low + high);
    sizes[i] = n; primitives += n; if (n == 0u) { inner++; }
  }
  let below = atomicAdd(&state[NODES], inner); let first = atomicAdd(&state[PRIMITIVES], primitives);

  // Children to slots, the best match first, see assignSlots in kernel.js. Eight slots at once, taken ones are out of the race
  var slots = array<u32, 8>(8u, 8u, 8u, 8u, 8u, 8u, 8u, 8u); var empty = 255u;
  for (var left = (1u << children) - 1u; left != 0u; ) {
    var best = 0.0; var who = 8u; var slot = 0u; let none = (vec4u(empty) & vec4u(1u, 2u, 4u, 8u)) == vec4u(0u); let nor = (vec4u(empty) & vec4u(16u, 32u, 64u, 128u)) == vec4u(0u);
    for (var rest = left; rest != 0u; rest &= rest - 1u) {
      let i = firstTrailingBit(rest); let m = middles[i]; let yz = vec4f(m.y + m.z, m.y - m.z, m.z - m.y, -m.y - m.z);
      let a = select(yz + m.x, vec4f(3e38), none); let b = select(yz - m.x, vec4f(3e38), nor); let c = min(a, b); let least = min(min(c.x, c.y), min(c.z, c.w));
      if (who == 8u || least < best) {
        let at = (dot(select(vec4u(0u), vec4u(1u, 2u, 4u, 8u), a == vec4f(least)), vec4u(1u)) | dot(select(vec4u(0u), vec4u(16u, 32u, 64u, 128u), b == vec4f(least)), vec4u(1u))) & empty;
        best = least; who = i; slot = firstTrailingBit(select(empty, at, at != 0u));
      }
    }
    slots[slot] = who; left &= ~(1u << who); empty &= ~(1u << slot);
  }

  let extent = bitcast<vec3u>(max(high - low, vec3f(1e-30)) / 254.0); let exponent = (extent >> vec3u(23u)) + min(extent & vec3u(0x7fffffu), vec3u(1u)) - 127u; let inverse = bitcast<vec3f>((127u - exponent) << vec3u(23u));
  // One byte for each slot, 0 to 3 and 4 to 7: what is in there, lowest and highest sides
  var info = vec2u(0u); var low0 = vec3u(0u); var low1 = vec3u(0u); var high0 = vec3u(0u); var high1 = vec3u(0u); var next = below; var used = first; var mask = 0u; var largest = -1.0; var turn = 0u;
  for (var s = 0u; s < 8u; s++) {
    let c = slots[s]; if (c == 8u) { continue; }
    let size = sizes[c]; let bit = (s & 3u) * 8u; var kind = 56u + s;
    if (size == 0u) {
      mask |= 1u << s; lists[next] = child[c]; next++;
      let e = highs[c] - lows[c]; let a = e.x * e.y + e.y * e.z + e.z * e.x; if (a > largest) { largest = a; turn = 7u ^ s; }
    } else {
      kind = (((1u << size) - 1u) << 5u) | (used - first); var x = child[c];
      for (var n = size; n > 1u; n--) { let t = p.room * 2u + x * 4u; let a = tree[t].w; let b = tree[t + 1u].w; lists[p.room * 2u + used] = select(b, a, a >= LEAF) & ~LEAF; used++; x = select(a, b, a >= LEAF); }
      lists[p.room * 2u + used] = x & ~LEAF; used++;
    }
    let l = vec3u(max(floor((lows[c] - low) * inverse - 1e-3), vec3f(0.0))) << vec3u(bit); let h = vec3u(min(ceil((highs[c] - low) * inverse + 1e-3), vec3f(255.0))) << vec3u(bit);
    if (s < 4u) { info.x |= kind << bit; low0 |= l; high0 |= h; } else { info.y |= kind << bit; low1 |= l; high1 |= h; }
  }
  let e = exponent & vec3u(255u); let o = (p.root + at) * 5u;
  nodes[o] = vec4u(bitcast<vec3u>(low), e.x | (e.y << 8u) | (e.z << 16u) | (mask << 24u));
  nodes[o + 1u] = vec4u((p.root + below) | (turn << 29u), p.first + first, info);
  nodes[o + 2u] = vec4u(low0.x, low1.x, low0.y, low1.y);
  nodes[o + 3u] = vec4u(low0.z, low1.z, high0.x, high1.x);
  nodes[o + 4u] = vec4u(high0.y, high1.y, high0.z, high1.z);
}

@compute @workgroup_size(${BLOCK}) fn finish(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= p.count) { return; }
  let t = lists[p.room * 2u + id.x]; let o = (p.first + id.x) * 3u;
  triangles[o] = vec4u(bitcast<vec3u>(corner(t * 3u)), t); triangles[o + 1u] = vec4u(bitcast<vec3u>(corner(t * 3u + 1u)), 0u); triangles[o + 2u] = vec4u(bitcast<vec3u>(corner(t * 3u + 2u)), 0u);
}`;

const compiled = new WeakMap();
/** Layouts and pipelines, once for each device. */
function pipelines(device) {
  if (compiled.has(device)) return compiled.get(device);
  const storage = (binding, type = 'storage') => ({ binding, visibility: 4, buffer: { type } }), layout = (label, entries) => device.createBindGroupLayout({ label: `widebvh ${label}`, entries });
  const params = layout('parameters', [{ binding: 0, visibility: 4, buffer: { type: 'uniform', hasDynamicOffset: true, minBindingSize: PARAMS.length * 4 } }]), main = layout('builder', Array.from({ length: 8 }, (_, i) => storage(i, i < 2 ? 'read-only-storage' : 'storage'))), side = layout('levels', [storage(0), storage(1)]);
  const compile = (code, group, names) => { const module = device.createShaderModule({ label: 'widebvh builder', code }), layout = device.createPipelineLayout({ bindGroupLayouts: [params, group] }); return names.map(async entryPoint => [entryPoint, await device.createComputePipelineAsync({ label: `widebvh ${entryPoint}`, layout, compute: { module, entryPoint } })]); };
  const all = Promise.all([...compile(BUILD, main, ['boxes', 'codes', 'count', 'reduce', 'scan', 'scatter', 'merge', 'widen', 'finish']), ...compile(LEVELS, side, ['reset', 'level'])]).then(list => ({ params, main, side, ...Object.fromEntries(list) }));
  all.catch(() => compiled.delete(device)); compiled.set(device, all); return all;
}

/** Working memory for one build at a time. Any number of meshes can share it, one after the other. */
export class BvhBuilder {
  /** Compiles the shaders, which is why it takes a moment. `maxTriangles` is the size of the largest mesh. */
  static async create(device, { maxTriangles }) {
    if (!(maxTriangles > 0 && maxTriangles <= MOST)) throw new RangeError(`maxTriangles must lie between 1 and ${MOST}`);
    return new BvhBuilder(device, Math.ceil(maxTriangles), await pipelines(device));
  }
  constructor(device, room, kit) {
    const { maxStorageBufferBindingSize: a, maxBufferSize: b } = device.limits, make = (name, size, usage = 0x80) => { if (size > Math.min(a, b)) throw new RangeError(`Building needs ${size} bytes in one buffer, this device allows ${Math.min(a, b)}. Request it with requiredLimits(adapter)`); return device.createBuffer({ label: `widebvh ${name}`, size, usage }); };
    this.device = device; this.maxTriangles = room; this.kit = kit; let table = 0; for (let n = DIGITS * Math.ceil(room / BLOCK); ; n = Math.ceil(n / BLOCK)) { table += n; if (n <= BLOCK) break; }
    this.tree = make('tree', room * 96); this.lists = make('lists', room * 16); this.table = make('table', table * 4); this.state = make('state', STATE * 4, 0x84); this.next = make('next', 16, 0x180);
    this.side = device.createBindGroup({ layout: kit.side, entries: [this.state, this.next].map((buffer, binding) => ({ binding, resource: { buffer } })) });
  }

  /**
   * Prepare the build of mesh `index` of a scene, which has to be there as `{ maxTriangles }`. `positions` and `indices`
   * are buffers with the usage STORAGE. Positions are 32-bit floats, `stride` and `offset` count in floats too.
   * Three corners in a row are a triangle if there are no `indices`.
   */
  prepare(scene, index, source) { return new BvhBuild(this, scene, index, source); }

  destroy() { for (const b of [this.tree, this.lists, this.table, this.state, this.next]) b.destroy(); }
}

class BvhBuild {
  constructor(builder, scene, index, { positions, indices = null, indexFormat = 'uint32', stride = 3, offset = 0, count }) {
    const { device, kit } = builder, place = scene.meshes[index]; if (!place?.maxTriangles) throw new RangeError('This mesh is not one for the graphics card, it needs maxTriangles');
    if (!['uint16', 'uint32'].includes(indexFormat)) throw new RangeError("indexFormat must be 'uint16' or 'uint32'");
    this.builder = builder; this.place = place; this.source = { kind: indices ? indexFormat === 'uint16' ? 1 : 2 : 0, stride, offset };
    this.most = Math.min(builder.maxTriangles, place.maxTriangles, Math.floor(indices ? indices.size / (indexFormat === 'uint16' ? 6 : 12) : positions.size / 4 / stride / 3));
    this.main = device.createBindGroup({ layout: kit.main, entries: [positions, indices ?? positions, builder.tree, builder.lists, builder.table, builder.state, scene.nodes, scene.triangles].map((buffer, binding) => ({ binding, resource: { buffer } })) });
    this.params = device.createBuffer({ label: 'widebvh parameters', size: ENTRIES * STEP, usage: 0x48 }); this.group = device.createBindGroup({ layout: kit.params, entries: [{ binding: 0, resource: { buffer: this.params, size: PARAMS.length * 4 } }] });
    this.count = -1; this.setCount(count ?? this.most);
  }

  /** Another number of triangles from the next submit on. */
  setCount(count) {
    if (!(count >= 0 && count <= this.most)) throw new RangeError(`Room for ${this.most} triangles, not ${count}`); if (count === this.count) return;
    const { builder: { device, maxTriangles: room, kit }, place, source } = this, levels = levelsFor(place.maxTriangles), entries = [], steps = [], groups = n => Math.ceil(n / BLOCK);
    const step = (pipeline, size, values = {}) => { steps.push({ pipeline, size, offset: entries.length * STEP }); entries.push({ count, room, ...source, root: place.root, first: place.first, levels, ...values }); };
    if (count > 1) {
      step(kit.boxes, groups(count)); step(kit.codes, groups(count)); const blocks = groups(count); let from = 0;
      for (let shift = 0; shift < CODE_BITS; shift += DIGIT_BITS) {
        const to = from ? 0 : room * 2, sizes = [DIGITS * blocks], starts = [0]; while (sizes.at(-1) > BLOCK) { starts.push(starts.at(-1) + sizes.at(-1)); sizes.push(groups(sizes.at(-1))); }
        const top = sizes.length - 1, sum = i => ({ source: starts[i], goal: starts[i + 1] ?? 0, size: sizes[i], last: +(i === top) });
        step(kit.count, blocks, { source: from, shift, blocks }); for (let i = 0; i < top; i++) step(kit.reduce, groups(sizes[i]), sum(i)); for (let i = top; i >= 0; i--) step(kit.scan, groups(sizes[i]), sum(i));
        step(kit.scatter, blocks, { source: from, goal: to, shift, blocks }); from = to;
      }
      // All rounds are known beforehand. `cap` is the height a round may reach so that the ones after it can still finish
      const rounds = []; let size = count, base = 0; from += room;
      while (size > BLOCK) { const lead = rounds.length & 1 ? BLOCK / 2 : BLOCK, rest = size - lead, left = lead / SHRINK + Math.floor(rest / BLOCK) * BLOCK / SHRINK + Math.ceil(rest % BLOCK / SHRINK); rounds.push({ size, lead, base, last: 0 }); base += size - left; size = left; }
      rounds.push({ size, lead: BLOCK, base, last: 1 }); let cap = levels * 3 - Math.ceil(Math.log2(size)) - 2 * (rounds.length - 1);
      for (const r of rounds) { const to = from === room ? room * 3 : room; cap += r.last ? Math.ceil(Math.log2(size)) : 2; step(kit.merge, r.last ? 1 : 1 + groups(r.size - r.lead), { ...r, cap, source: from, goal: to }); from = to; }
    } else if (count) step(kit.boxes, 1);
    this.steps = steps; this.levels = count > 3 ? levels : 1; this.last = entries.length; step(null, 0); this.steps.pop(); this.count = count;
    const words = new Uint32Array(entries.length * STEP / 4); entries.forEach((e, i) => PARAMS.forEach((name, k) => { words[i * STEP / 4 + k] = e[name] ?? 0; })); device.queue.writeBuffer(this.params, 0, words);
  }

  /**
   * Record the build into a compute pass. The pass may be shared with whatever moves the corners before and with whatever
   * traces rays afterwards. Pipeline and bind groups 0 and 1 are others then.
   */
  encode(pass) {
    const { builder: { kit, side, next }, main, group, steps } = this, at = this.last * STEP, use = pipeline => pass.setPipeline(pipeline);
    use(kit.reset); pass.setBindGroup(0, group, [at]); pass.setBindGroup(1, side); pass.dispatchWorkgroups(1); pass.setBindGroup(1, main);
    for (const { pipeline, size, offset } of steps) { use(pipeline); pass.setBindGroup(0, group, [offset]); pass.dispatchWorkgroups(size); }
    pass.setBindGroup(0, group, [at]);
    for (let i = 0; i < this.levels; i++) { use(kit.level); pass.setBindGroup(1, side); pass.dispatchWorkgroups(1); use(kit.widen); pass.setBindGroup(1, main); pass.dispatchWorkgroupsIndirect(next, 0); }
    if (this.count) { use(kit.finish); pass.dispatchWorkgroups(Math.ceil(this.count / BLOCK)); }
  }

  destroy() { this.params.destroy(); }
}
