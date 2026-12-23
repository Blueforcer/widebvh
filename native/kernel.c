/**
 * The builder of src/kernel.js once more, in C for WebAssembly with SIMD. Both make the same tree, bit for bit, and the
 * tests hold them to it: whoever changes one of them changes the other. The comments there explain the method, those
 * here only what is different.
 *
 * No library and no allocator. src/native.js lays out the memory and passes the addresses. After a change:
 * node native/build.mjs
 */
#include <wasm_simd128.h>

typedef unsigned char u8; typedef unsigned int u32; typedef int i32; typedef float f32; typedef double f64;
#define BINS 16
#define SWEEP 12
#define CHUNK 64
#define INF __builtin_inff()
#define EXPORT(name) __attribute__((export_name(#name))) name

/** The fourth lane of `lo` carries the number of the primitive, so that it moves along when boxes trade places. */
typedef struct { v128_t lo, hi; } Box;
/** Inner node of the binary tree. A child >= 0 is a node, < 0 is ~position of a leaf. */
typedef struct { i32 left, right, start, length; f32 cost[7]; u8 plan[8]; } Node;
typedef struct { i32 count, used; Box *leaves, *boxes; Node *nodes; } Tree;

static inline Box empty(void) { return (Box){ wasm_f32x4_const_splat(INF), wasm_f32x4_const_splat(-INF) }; }
static inline Box merge(Box a, Box b) { return (Box){ wasm_f32x4_pmin(a.lo, b.lo), wasm_f32x4_pmax(a.hi, b.hi) }; }
static inline v128_t centre(Box b) { return wasm_f32x4_add(b.lo, b.hi); }
static inline f32 lane(const v128_t *v, u32 axis) { return ((const f32 *)v)[axis]; }
static inline f32 area(Box b) {
  v128_t e = wasm_f32x4_sub(b.hi, b.lo), p = wasm_f32x4_mul(e, wasm_i32x4_shuffle(e, e, 1, 2, 0, 3));
  return wasm_f32x4_extract_lane(p, 0) + wasm_f32x4_extract_lane(p, 1) + wasm_f32x4_extract_lane(p, 2);
}
static inline f64 half_area(const Box *b) {
  f64 x = (f64)lane(&b->hi, 0) - lane(&b->lo, 0), y = (f64)lane(&b->hi, 1) - lane(&b->lo, 1), z = (f64)lane(&b->hi, 2) - lane(&b->lo, 2); return x * y + y * z + z * x;
}
static inline void swap(Box *b, u32 i, u32 j) { Box t = b[i]; b[i] = b[j]; b[j] = t; }

static u32 split_few(Box *b, u32 a, u32 count) {
  f32 best = INF; u32 pick = 0; b += a;
  if (count == 3) { for (u32 i = 0; i < 3; i++) { f32 cost = area(b[i]) + area(merge(b[(i + 1) % 3], b[(i + 2) % 3])) * 2; if (cost < best) { best = cost; pick = i; } } swap(b, 0, pick); return a + 1; }
  Box p = merge(b[0], b[1]), q = merge(b[2], b[3]);
  f32 cost[7] = { area(b[0]) + area(merge(b[1], q)) * 3, area(b[1]) + area(merge(b[0], q)) * 3, area(b[2]) + area(merge(b[3], p)) * 3, area(b[3]) + area(merge(b[2], p)) * 3,
    area(p) * 2 + area(q) * 2, area(merge(b[0], b[2])) * 2 + area(merge(b[1], b[3])) * 2, area(merge(b[0], b[3])) * 2 + area(merge(b[1], b[2])) * 2 };
  for (u32 i = 0; i < 7; i++) if (cost[i] < best) { best = cost[i]; pick = i; }
  if (pick < 4) { swap(b, 0, pick); return a + 1; }
  swap(b, 1, pick - 3); return a + 2;
}

/** Sorts by counting for each leaf how many come before it, along all three axes at once. */
static u32 split_small(Box *leaves, u32 from, u32 count) {
  Box *b = leaves + from, moved[SWEEP]; v128_t key[SWEEP], rank[SWEEP]; u8 sorted[4][SWEEP]; f32 suffix[SWEEP], best = INF; u32 best_axis = 0, left = count >> 1;
  for (u32 i = 0; i < count; i++) { key[i] = centre(b[i]); rank[i] = wasm_i32x4_const_splat(0); }
  for (u32 i = 1; i < count; i++) for (u32 j = 0; j < i; j++) { v128_t after = wasm_f32x4_gt(key[j], key[i]); rank[j] = wasm_i32x4_sub(rank[j], after); rank[i] = wasm_i32x4_add(rank[i], wasm_i32x4_add(after, wasm_i32x4_const_splat(1))); }
  for (u32 i = 0; i < count; i++) { sorted[0][wasm_i32x4_extract_lane(rank[i], 0)] = i; sorted[1][wasm_i32x4_extract_lane(rank[i], 1)] = i; sorted[2][wasm_i32x4_extract_lane(rank[i], 2)] = i; }
  for (u32 axis = 0; axis < 3; axis++) {
    u8 *list = sorted[axis];
    Box box = empty(); for (u32 i = count - 1; i > 0; i--) { box = merge(box, b[list[i]]); suffix[i] = area(box) * (f32)(count - i); }
    box = empty(); for (u32 i = 1; i < count; i++) { box = merge(box, b[list[i - 1]]); f32 cost = area(box) * (f32)i + suffix[i]; if (cost < best) { best = cost; best_axis = axis; left = i; } }
  }
  for (u32 i = 0; i < count; i++) moved[i] = b[sorted[best_axis][i]];
  for (u32 i = 0; i < count; i++) b[i] = moved[i];
  return from + left;
}

static u32 split_binned(Box *leaves, u32 from, u32 to) {
  u32 count = to - from; v128_t low = wasm_f32x4_const_splat(INF), high = wasm_f32x4_const_splat(-INF);
  for (u32 i = from; i < to; i++) { v128_t c = centre(leaves[i]); low = wasm_f32x4_pmin(low, c); high = wasm_f32x4_pmax(high, c); }
  v128_t extent = wasm_f32x4_sub(high, low), wide = wasm_f32x4_gt(extent, wasm_f32x4_const_splat(1e-30f)), scale = wasm_v128_and(wasm_f32x4_div(wasm_f32x4_const_splat(BINS * 0.99999f), extent), wide);
  Box bins[3][BINS]; u32 filled[3][BINS] = { 0 }; v128_t index[CHUNK]; for (u32 i = 0; i < 3 * BINS; i++) bins[i / BINS][i % BINS] = empty();
  // First the bins of a few leaves, then the filling. In one go the processor waits for every address before the next load
  for (u32 k = from; k < to; k += CHUNK) {
    u32 n = to - k < CHUNK ? to - k : CHUNK; for (u32 i = 0; i < n; i++) index[i] = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_mul(wasm_f32x4_sub(centre(leaves[k + i]), low), scale));
    for (u32 i = 0; i < n; i++) {
      Box b = leaves[k + i]; u32 x = wasm_i32x4_extract_lane(index[i], 0), y = wasm_i32x4_extract_lane(index[i], 1), z = wasm_i32x4_extract_lane(index[i], 2);
      bins[0][x] = merge(bins[0][x], b); filled[0][x]++; bins[1][y] = merge(bins[1][y], b); filled[1][y]++; bins[2][z] = merge(bins[2][z], b); filled[2][z]++;
    }
  }
  // Empty bins need no exception: with nothing on one side the price is not a number, and that is never the lowest
  f32 best = INF; i32 best_axis = -1, best_bin = 0, axes = wasm_i32x4_bitmask(wide);
  for (i32 axis = 0; axis < 3; axis++) {
    if (!(axes >> axis & 1)) continue; f32 right[BINS]; u32 n = 0; Box box = empty();
    for (i32 i = BINS - 1; i > 0; i--) { box = merge(box, bins[axis][i]); n += filled[axis][i]; right[i] = area(box) * (f32)n; }
    box = empty(); n = 0; for (i32 i = 0; i < BINS - 1; i++) { box = merge(box, bins[axis][i]); n += filled[axis][i]; f32 cost = area(box) * (f32)n + right[i + 1]; if (cost < best) { best = cost; best_axis = axis; best_bin = i; } }
  }
  if (best_axis < 0) return from + (count >> 1);
  // Boxes trade places even if they need not: which side one belongs to is anyone's guess, and a wrong guess by the processor costs more
  f32 origin = lane(&low, best_axis), step = lane(&scale, best_axis); u32 mid = from;
  for (u32 i = from; i < to; i++) { Box b = leaves[i]; u32 left = (i32)((lane(&leaves[i].lo, best_axis) + lane(&leaves[i].hi, best_axis) - origin) * step) <= best_bin; leaves[i] = leaves[mid]; leaves[mid] = b; mid += left; }
  return mid == from || mid == to ? from + (count >> 1) : mid;
}

u32 EXPORT(split)(Box *leaves, u32 from, u32 to) {
  u32 count = to - from; return count == 2 ? from + 1 : count <= 4 ? split_few(leaves, from, count) : count <= SWEEP ? split_small(leaves, from, count) : split_binned(leaves, from, to);
}

void EXPORT(load)(const f32 *bounds, Box *leaves, u32 count) {
  for (u32 i = 0; i < count; i++, bounds += 6) { leaves[i].lo = wasm_f32x4_make(bounds[0], bounds[1], bounds[2], 0); leaves[i].lo = wasm_i32x4_replace_lane(leaves[i].lo, 3, i); leaves[i].hi = wasm_f32x4_make(bounds[3], bounds[4], bounds[5], 0); }
}

/** `stack` has room for one number per leaf. */
void EXPORT(grow)(Tree *t, u32 *stack) {
  Node *n = t->nodes; Box *leaves = t->leaves; i32 used = 1; u32 depth = 1; stack[0] = 0; n[0].start = 0; n[0].length = t->count;
  while (depth) {
    u32 x = stack[--depth], from = n[x].start, to = from + n[x].length, mid = split(leaves, from, to);
    if (mid - from > 1) { n[x].left = used; n[used].start = from; n[used].length = mid - from; stack[depth++] = used++; } else n[x].left = ~from;
    if (to - mid > 1) { n[x].right = used; n[used].start = mid; n[used].length = to - mid; stack[depth++] = used++; } else n[x].right = ~mid;
  }
  for (i32 x = used - 1; x >= 0; x--) { i32 l = n[x].left, r = n[x].right; t->boxes[x] = merge(l < 0 ? leaves[~l] : t->boxes[l], r < 0 ? leaves[~r] : t->boxes[r]); }
  t->used = used;
}

void EXPORT(collapse)(Tree *t, f64 primitive_cost, f64 scale, i32 most) {
  Node *n = t->nodes; f64 L[7], R[7];
  for (i32 x = t->used - 1; x >= 0; x--) {
    Node *o = n + x; i32 l = o->left, r = o->right; f64 own = half_area(t->boxes + x) * scale, best = __builtin_inf();
    if (l < 0) { f64 c = half_area(t->leaves + ~l) * scale * primitive_cost; for (i32 i = 0; i < 7; i++) L[i] = c; } else for (i32 i = 0; i < 7; i++) L[i] = n[l].cost[i];
    if (r < 0) { f64 c = half_area(t->leaves + ~r) * scale * primitive_cost; for (i32 i = 0; i < 7; i++) R[i] = c; } else for (i32 i = 0; i < 7; i++) R[i] = n[r].cost[i];
    for (i32 k = 0; k < 8; k++) o->plan[k] = 0;
    for (i32 k = 1; k < 8; k++) { f64 c = L[k - 1] + R[7 - k]; if (c < best) { best = c; o->plan[0] = k; } }
    best += own; if (o->length <= most && own * o->length * primitive_cost <= best) { best = own * o->length * primitive_cost; o->plan[1] = 1; }
    o->cost[0] = best;
    for (i32 j = 2; j < 8; j++) { for (i32 k = 1; k < j; k++) { f64 c = L[k - 1] + R[j - k - 1]; if (c < best) { best = c; o->plan[j] = k; } } o->cost[j - 1] = best; }
  }
}

/** Needs room for `slots` entries behind `count`, returns the new count. */
u32 EXPORT(gather)(const Node *n, i32 x, i32 slots, i32 *list, u32 count) {
  if (x >= 0) while (slots > 1 && !n[x].plan[slots]) slots--;
  if (x < 0 || slots < 2) { list[count] = x; return count + 1; }
  i32 k = n[x].plan[slots]; return gather(n, n[x].right, slots - k, list, gather(n, n[x].left, k, list, count));
}

/** Children to slots, the best match first. */
static void assign(u32 count, const Box *child, const Box *parent, i32 *slot) {
  v128_t match[8][2], middle = centre(*parent), none = wasm_f32x4_const_splat(INF);
  for (u32 i = 0; i < count; i++) {
    v128_t c = wasm_f32x4_sub(centre(child[i]), middle), n = wasm_f32x4_neg(c), x = wasm_i32x4_shuffle(c, c, 0, 0, 0, 0), y = wasm_i32x4_shuffle(c, n, 1, 1, 5, 5), z = wasm_i32x4_shuffle(c, n, 2, 6, 2, 6);
    match[i][0] = wasm_f32x4_add(wasm_f32x4_add(x, y), z); match[i][1] = wasm_f32x4_add(wasm_f32x4_sub(y, x), z);
  }
  for (i32 s = 0; s < 8; s++) slot[s] = -1;
  for (u32 left = count; left; left--) {
    // Lowest of all, then where it stands first. What is taken is out of the race with an infinite price
    v128_t least = none; for (u32 i = 0; i < count; i++) least = wasm_f32x4_pmin(least, wasm_f32x4_pmin(match[i][0], match[i][1]));
    least = wasm_f32x4_pmin(least, wasm_i32x4_shuffle(least, least, 2, 3, 0, 1)); least = wasm_f32x4_pmin(least, wasm_i32x4_shuffle(least, least, 1, 0, 3, 2));
    u32 c = 0, at; while (!(at = wasm_i32x4_bitmask(wasm_f32x4_eq(match[c][0], least)) | wasm_i32x4_bitmask(wasm_f32x4_eq(match[c][1], least)) << 4)) c++;
    at = __builtin_ctz(at); slot[at] = c; match[c][0] = match[c][1] = none; for (u32 i = 0; i < count; i++) ((f32 *)match[i])[at] = INF;
  }
}

/** Eight values of one axis as bytes, those of empty slots 0. */
static inline void bytes(u8 *out, v128_t a, v128_t b, v128_t filled) { v128_t s = wasm_i16x8_narrow_i32x4(wasm_i32x4_trunc_sat_f32x4(a), wasm_i32x4_trunc_sat_f32x4(b)); wasm_v128_store64_lane(out, wasm_v128_and(wasm_u8x16_narrow_i16x8(s, s), filled), 0); }

static void quantise(u8 *out, const Box *parent, const Box *child, const i32 *slot) {
  f32 low[3][8], high[3][8]; u8 filled[16] = { 0 };
  for (i32 s = 0; s < 8; s++) { const Box *b = slot[s] < 0 ? parent : child + slot[s]; filled[s] = slot[s] < 0 ? 0 : 255; for (i32 a = 0; a < 3; a++) { low[a][s] = lane(&b->lo, a); high[a][s] = lane(&b->hi, a); } }
  v128_t mask = wasm_v128_load(filled), margin = wasm_f32x4_const_splat(1e-3f);
  for (i32 a = 0; a < 3; a++) {
    f32 origin = lane(&parent->lo, a), extent = lane(&parent->hi, a) - origin; ((f32 *)out)[a] = origin; union { f32 f; u32 i; } u = { (extent > 1e-30f ? extent : 1e-30f) / 254 };
    i32 e = (i32)(u.i >> 23) - 127 + ((u.i & 0x7fffff) != 0); out[12 + a] = e; u.f = 1; u.i -= (u32)e << 23; v128_t o = wasm_f32x4_splat(origin), inverse = wasm_f32x4_splat(u.f);
#define LOW(p) wasm_f32x4_floor(wasm_f32x4_sub(wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(p), o), inverse), margin))
#define HIGH(p) wasm_f32x4_ceil(wasm_f32x4_add(wasm_f32x4_mul(wasm_f32x4_sub(wasm_v128_load(p), o), inverse), margin))
    bytes(out + 32 + a * 8, LOW(low[a]), LOW(low[a] + 4), mask); bytes(out + 56 + a * 8, HIGH(high[a]), HIGH(high[a] + 4), mask);
  }
}

/** Writes the nodes behind `out`, at the end of the memory, which grows as needed. Returns their number, 0 if it cannot grow. */
u32 EXPORT(pack)(const Tree *t, const i32 *roots, u32 root_count, u32 *order, u32 *stack, u8 *out) {
  const Node *n = t->nodes; u32 nodes = root_count, used = 0, depth = 0, room = 0; Box child[8]; i32 list[8], slot[8], size[8];
  for (i32 i = root_count - 1; i >= 0; i--) { stack[depth++] = roots[i]; stack[depth++] = i; }
  while (depth) {
    u32 at = stack[--depth], x = stack[--depth], k = n[x].plan[0], count = gather(n, n[x].right, 8 - k, list, gather(n, n[x].left, k, list, 0)), inner = 0;
    for (u32 i = 0; i < count; i++) { i32 y = list[i]; child[i] = y < 0 ? t->leaves[~y] : t->boxes[y]; size[i] = y < 0 ? 1 : n[y].plan[1] ? n[y].length : 0; inner += !size[i]; }
    u32 end = (u32)out + (nodes + inner) * 80;
    if (end > room) { room = __builtin_wasm_memory_size(0) << 16; if (end > room) { u32 more = ((end - room) >> 16) + 1 + ((room - (u32)out) >> 17); if (__builtin_wasm_memory_grow(0, more) == (unsigned long)-1) return 0; room += more << 16; } }
    u8 *b = out + at * 80; u32 *w = (u32 *)b, mask = 0, leaves = 0, turn = 0; f32 largest = -1; for (i32 i = 0; i < 20; i++) w[i] = 0;
    assign(count, child, t->boxes + x, slot); w[5] = used;
    for (i32 s = 0; s < 8; s++) {
      i32 c = slot[s]; if (c < 0) continue; i32 m = size[c];
      if (m) { b[24 + s] = ((1 << m) - 1) << 5 | leaves; leaves += m; } else { f32 a = area(child[c]); if (a > largest) { largest = a; turn = 7 ^ s; } mask |= 1 << s; b[24 + s] = 1 << 5 | (24 + s); }
    }
    w[4] = nodes | turn << 29; quantise(b, t->boxes + x, child, slot); b[15] = mask;
    for (i32 s = 0; s < 8; s++) {
      i32 c = slot[s]; if (c < 0) continue; i32 y = list[c], m = size[c];
      if (m) { u32 from = y < 0 ? ~y : n[y].start; for (i32 i = 0; i < m; i++) order[used++] = wasm_i32x4_extract_lane(t->leaves[from + i].lo, 3); } else { stack[depth++] = y; stack[depth++] = nodes++; }
    }
  }
  return nodes;
}
