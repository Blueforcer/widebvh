/**
 * The builder: axis-aligned boxes in, an 8-wide compressed BVH out.
 *
 * Everything lives inside one function without outer references, so `parallel.js` can send its source text to
 * workers. That also is why there is no import here and why constants are repeated instead of shared.
 *
 * 1. `grow`     binary tree down to single primitives. Exact sweep for small nodes, 16 bins per axis for the rest.
 * 2. `collapse` cheapest way to turn it into nodes with up to eight children (dynamic programming, Ylitie et al.
 *               2017, section 4.2). It also decides which subtrees become leaves with two or three primitives.
 * 3. `pack`     80-byte nodes: a common origin, one exponent per axis, 8 bits per child box side.
 *
 * Child references in the binary tree: `>= 0` is an inner node, `< 0` is `~position` of a primitive.
 */
export function createKernel() {
  const BINS = 16, SWEEP = 8, MAX_LEAF = 3;
  const binCount = new Int32Array(3 * BINS), binBox = new Float32Array(18 * BINS), rightCost = new Float64Array(BINS);
  const sorted = [0, 1, 2].map(() => new Int32Array(SWEEP)), keys = new Float64Array(SWEEP), suffix = new Float64Array(SWEEP + 1);
  const tempBox = new Float32Array(6 * SWEEP), tempOrder = new Uint32Array(SWEEP);
  const box = new Float64Array(6);

  const emptyBox = () => { box[0] = box[1] = box[2] = Infinity; box[3] = box[4] = box[5] = -Infinity; };
  /** Extend `box` by six values of `b` and return half its surface area. */
  const extend = (b, o) => {
    if (b[o] < box[0]) box[0] = b[o]; if (b[o + 1] < box[1]) box[1] = b[o + 1]; if (b[o + 2] < box[2]) box[2] = b[o + 2];
    if (b[o + 3] > box[3]) box[3] = b[o + 3]; if (b[o + 4] > box[4]) box[4] = b[o + 4]; if (b[o + 5] > box[5]) box[5] = b[o + 5];
    const x = box[3] - box[0], y = box[4] - box[1], z = box[5] - box[2]; return x * y + y * z + z * x;
  };
  const halfArea = (b, o) => { const x = b[o + 3] - b[o], y = b[o + 4] - b[o + 1], z = b[o + 5] - b[o + 2]; return x * y + y * z + z * x; };

  /**
   * Find the best split of the primitives [from, to), sort them accordingly and return the position of the second
   * half. `bounds` and `order` are reordered in place. Needs at least two primitives.
   */
  function split(bounds, order, from, to) {
    const count = to - from;
    if (count === 2) return from + 1;
    return count <= SWEEP ? splitSmall(bounds, order, from, count) : splitBinned(bounds, order, from, to);
  }

  /** Every possible split along every axis. For a handful of primitives that is cheaper than filling bins, and exact. */
  function splitSmall(bounds, order, from, count) {
    let best = Infinity, bestAxis = 0, bestLeft = count >> 1;
    for (let axis = 0; axis < 3; axis++) {
      const list = sorted[axis];
      for (let i = 0; i < count; i++) {
        const o = (from + i) * 6 + axis, key = bounds[o] + bounds[o + 3]; let j = i;
        while (j > 0 && keys[j - 1] > key) { keys[j] = keys[j - 1]; list[j] = list[j - 1]; j--; }
        keys[j] = key; list[j] = from + i;
      }
      emptyBox(); for (let i = count - 1; i > 0; i--) suffix[i] = extend(bounds, list[i] * 6) * (count - i);
      emptyBox(); for (let i = 1; i < count; i++) { const cost = extend(bounds, list[i - 1] * 6) * i + suffix[i]; if (cost < best) { best = cost; bestAxis = axis; bestLeft = i; } }
    }
    const list = sorted[bestAxis];
    for (let i = 0; i < count; i++) { const s = list[i] * 6, d = i * 6; tempOrder[i] = order[list[i]]; for (let k = 0; k < 6; k++) tempBox[d + k] = bounds[s + k]; }
    for (let i = 0; i < count; i++) order[from + i] = tempOrder[i];
    for (let i = 0, d = from * 6; i < count * 6; i++) bounds[d + i] = tempBox[i];
    return from + bestLeft;
  }

  function splitBinned(bounds, order, from, to) {
    const count = to - from, end = to * 6;
    // Centres are kept doubled (min + max), the factor cancels out
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let o = from * 6; o < end; o += 6) {
      const x = bounds[o] + bounds[o + 3], y = bounds[o + 1] + bounds[o + 4], z = bounds[o + 2] + bounds[o + 5];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const scale = extent => extent > 0 ? BINS * 0.99999 / extent : 0, sx = scale(x1 - x0), sy = scale(y1 - y0), sz = scale(z1 - z0);
    binCount.fill(0); for (let o = 0; o < 18 * BINS; o += 6) { binBox[o] = binBox[o + 1] = binBox[o + 2] = Infinity; binBox[o + 3] = binBox[o + 4] = binBox[o + 5] = -Infinity; }
    for (let o = from * 6; o < end; o += 6) {
      const a = bounds[o], b = bounds[o + 1], c = bounds[o + 2], d = bounds[o + 3], e = bounds[o + 4], f = bounds[o + 5];
      let i = (a + d - x0) * sx | 0; binCount[i]++; i *= 6;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 3]) binBox[i + 3] = d; if (e > binBox[i + 4]) binBox[i + 4] = e; if (f > binBox[i + 5]) binBox[i + 5] = f;
      i = BINS + ((b + e - y0) * sy | 0); binCount[i]++; i *= 6;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 3]) binBox[i + 3] = d; if (e > binBox[i + 4]) binBox[i + 4] = e; if (f > binBox[i + 5]) binBox[i + 5] = f;
      i = 2 * BINS + ((c + f - z0) * sz | 0); binCount[i]++; i *= 6;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 3]) binBox[i + 3] = d; if (e > binBox[i + 4]) binBox[i + 4] = e; if (f > binBox[i + 5]) binBox[i + 5] = f;
    }
    let best = Infinity, bestAxis = -1, bestBin = 0;
    for (let axis = 0; axis < 3; axis++) {
      if (!(axis === 0 ? sx : axis === 1 ? sy : sz)) continue;
      const first = axis * BINS; let n = 0, cost = Infinity;
      emptyBox(); for (let i = BINS - 1; i > 0; i--) { const c = binCount[first + i]; if (c) { n += c; cost = extend(binBox, (first + i) * 6) * n; } rightCost[i] = cost; }
      emptyBox(); n = 0; cost = Infinity;
      for (let i = 0; i < BINS - 1; i++) { const c = binCount[first + i]; if (c) { n += c; cost = extend(binBox, (first + i) * 6) * n; } if (n === count) break; const sum = cost + rightCost[i + 1]; if (sum < best) { best = sum; bestAxis = axis; bestBin = i; } }
    }
    if (bestAxis < 0) return from + (count >> 1);   // all centres coincide
    const low = bestAxis === 0 ? x0 : bestAxis === 1 ? y0 : z0, s = bestAxis === 0 ? sx : bestAxis === 1 ? sy : sz;
    let i = from * 6 + bestAxis, j = end - 6 + bestAxis;
    for (;;) {
      while (i <= j && ((bounds[i] + bounds[i + 3] - low) * s | 0) <= bestBin) i += 6;
      while (i <= j && ((bounds[j] + bounds[j + 3] - low) * s | 0) > bestBin) j -= 6;
      if (i >= j) break;
      const p = i - bestAxis, q = j - bestAxis; let t;
      t = bounds[p]; bounds[p] = bounds[q]; bounds[q] = t; t = bounds[p + 1]; bounds[p + 1] = bounds[q + 1]; bounds[q + 1] = t; t = bounds[p + 2]; bounds[p + 2] = bounds[q + 2]; bounds[q + 2] = t;
      t = bounds[p + 3]; bounds[p + 3] = bounds[q + 3]; bounds[q + 3] = t; t = bounds[p + 4]; bounds[p + 4] = bounds[q + 4]; bounds[q + 4] = t; t = bounds[p + 5]; bounds[p + 5] = bounds[q + 5]; bounds[q + 5] = t;
      const u = p / 6, v = q / 6; t = order[u]; order[u] = order[v]; order[v] = t; i += 6; j -= 6;
    }
    const mid = (i - bestAxis) / 6; return mid === from || mid === to ? from + (count >> 1) : mid;
  }

  /** Binary tree over all primitives. Parents always precede their children in the arrays. */
  function grow(bounds, order, count) {
    const size = Math.max(1, count - 1), left = new Int32Array(size), right = new Int32Array(size), start = new Int32Array(size), length = new Int32Array(size);
    const stack = []; let used = 1; length[0] = count; if (count > 1) stack.push(0);
    while (stack.length) {
      const x = stack.pop(), from = start[x], to = from + length[x], mid = split(bounds, order, from, to);
      if (mid - from > 1) { left[x] = used; start[used] = from; length[used] = mid - from; stack.push(used++); } else left[x] = ~from;
      if (to - mid > 1) { right[x] = used; start[used] = mid; length[used] = to - mid; stack.push(used++); } else right[x] = ~mid;
    }
    // Boxes from the bottom up
    const boxes = new Float32Array(size * 6);
    for (let x = count > 1 ? used - 1 : -1; x >= 0; x--) {
      const l = left[x], r = right[x], A = l < 0 ? bounds : boxes, B = r < 0 ? bounds : boxes, a = (l < 0 ? ~l : l) * 6, b = (r < 0 ? ~r : r) * 6, o = x * 6;
      for (let k = 0; k < 3; k++) { const u = A[a + k], v = B[b + k], s = A[a + 3 + k], t = B[b + 3 + k]; boxes[o + k] = u < v ? u : v; boxes[o + 3 + k] = s > t ? s : t; }
    }
    return { count, used: count > 1 ? used : 0, left, right, start, length, boxes, bounds, order };
  }

  /**
   * `cost[x * 7 + i]` is the price of subtree x if it may occupy up to i + 1 of its parent's eight slots, in units of
   * "area times one node visit". `scale` is one over the area of the whole scene. `plan[x * 8 + j]` says how many of j
   * slots go to the left child, 0 if fewer do as well. `plan[x * 8]` is that division for x as a node of its own,
   * `plan[x * 8 + 1]` is 1 if x becomes a leaf.
   */
  function collapse(tree, primitiveCost, scale, maxLeaf = MAX_LEAF) {
    const { used, left, right, length, boxes, bounds } = tree, cost = new Float32Array(used * 7), plan = new Uint8Array(used * 8), L = new Float64Array(7), R = new Float64Array(7);
    for (let x = used - 1; x >= 0; x--) {
      const l = left[x], r = right[x], area = halfArea(boxes, x * 6) * scale, o = x * 7, h = x * 8;
      if (l < 0) L.fill(halfArea(bounds, ~l * 6) * scale * primitiveCost); else for (let i = 0; i < 7; i++) L[i] = cost[l * 7 + i];
      if (r < 0) R.fill(halfArea(bounds, ~r * 6) * scale * primitiveCost); else for (let i = 0; i < 7; i++) R[i] = cost[r * 7 + i];
      let best = Infinity; for (let k = 1; k < 8; k++) { const c = L[k - 1] + R[7 - k]; if (c < best) { best = c; plan[h] = k; } }
      best += area; const n = length[x]; if (n <= maxLeaf && area * n * primitiveCost <= best) { best = area * n * primitiveCost; plan[h + 1] = 1; }
      cost[o] = best;
      for (let j = 2; j < 8; j++) { for (let k = 1; k < j; k++) { const c = L[k - 1] + R[j - k - 1]; if (c < best) { best = c; plan[h + j] = k; } } cost[o + j - 1] = best; }
    }
    tree.cost = cost; tree.plan = plan; return tree;
  }

  /** Append to `list` the at most `slots` nodes that subtree x contributes to its parent. */
  function gather(tree, x, slots, list) {
    if (x < 0) { list.push(x); return; }
    const { plan, left, right } = tree; while (slots > 1 && !plan[x * 8 + slots]) slots--;
    if (slots < 2) { list.push(x); return; }
    const k = plan[x * 8 + slots]; gather(tree, left[x], k, list); gather(tree, right[x], slots - k, list);
  }

  const match = new Float64Array(64), slotOf = new Int32Array(8);
  /**
   * Distribute children over the eight slots so that a ray of any direction meets them roughly front to back: slot s
   * suits a child on the side of high x, y, z if s & 4, s & 2, s & 1 are set, and of low ones if not.
   */
  function assignSlots(count, childBoxes, parent, slots) {
    const cx = parent[0] + parent[3], cy = parent[1] + parent[4], cz = parent[2] + parent[5];
    for (let i = 0; i < count; i++) {
      const o = i * 6, x = childBoxes[o] + childBoxes[o + 3] - cx, y = childBoxes[o + 1] + childBoxes[o + 4] - cy, z = childBoxes[o + 2] + childBoxes[o + 5] - cz;
      for (let s = 0; s < 8; s++) match[i * 8 + s] = (s & 4 ? -x : x) + (s & 2 ? -y : y) + (s & 1 ? -z : z);
      slotOf[i] = -1;
    }
    slots.fill(-1);
    for (let round = 0; round < count; round++) {
      let best = Infinity, child = 0, slot = 0;
      for (let i = 0; i < count; i++) { if (slotOf[i] >= 0) continue; for (let s = 0; s < 8; s++) if (slots[s] < 0 && match[i * 8 + s] < best) { best = match[i * 8 + s]; child = i; slot = s; } }
      slotOf[child] = slot; slots[slot] = child;
    }
  }

  const slots = new Int32Array(8), childBoxes = new Float32Array(48);
  /**
   * Write one node with `count` children. Their boxes stand in `childBoxes`, `leafSize[i]` is the number of primitives
   * of child i, 0 for an inner node. Afterwards `slots` tells which child went into which slot.
   */
  function writeNode(out, at, parent, count, leafSize, firstChild, firstPrimitive) {
    const { words, bytes } = out, w = at * 20, b = w * 4; assignSlots(count, childBoxes, parent, slots);
    let innerMask = 0, primitives = 0; words[w + 4] = firstChild; words[w + 5] = firstPrimitive;
    for (let s = 0; s < 8; s++) {
      const c = slots[s]; if (c < 0) continue; const n = leafSize[c];
      if (n) { bytes[b + 24 + s] = ((1 << n) - 1) << 5 | primitives; primitives += n; } else { innerMask |= 1 << s; bytes[b + 24 + s] = 1 << 5 | (24 + s); }
    }
    bytes[b + 15] = innerMask; quantise(out, at, parent, taken(slots), slots);
  }

  const filledSlots = new Int32Array(8), taken = slots => { for (let s = 0; s < 8; s++) filledSlots[s] = slots[s] < 0 ? 0 : 1; return filledSlots; };
  /**
   * Origin, exponents and child boxes of node `at`. `filled[s]` is 0 for an empty slot. The box of slot s stands in
   * `childBoxes` at `where[s]`, or at s itself.
   */
  function quantise({ bytes, floats }, at, parent, filled, where) {
    const w = at * 20, b = w * 4;
    for (let axis = 0; axis < 3; axis++) {
      floats[w + axis] = parent[axis]; const origin = floats[w + axis], extent = Math.max(parent[axis + 3] - origin, 1e-30);
      // 254 instead of 255 leaves room for the margin below
      const exponent = Math.max(-126, Math.min(127, Math.ceil(Math.log2(extent / 254)))), inverse = 2 ** -exponent; bytes[b + 12 + axis] = exponent & 255;
      for (let s = 0; s < 8; s++) {
        if (!filled[s]) continue; const c = (where ? where[s] : s) * 6 + axis;
        const low = Math.floor((childBoxes[c] - origin) * inverse - 1e-3), high = Math.ceil((childBoxes[c + 3] - origin) * inverse + 1e-3);
        bytes[b + 32 + axis * 8 + s] = low < 0 ? 0 : low; bytes[b + 56 + axis * 8 + s] = high > 255 ? 255 : high;
      }
    }
  }

  const views = words => ({ words, bytes: new Uint8Array(words.buffer), floats: new Float32Array(words.buffer) });
  /**
   * Turn the subtrees `roots` into nodes. Node i of the result belongs to roots[i], everything below follows. Child
   * and primitive numbers are relative to this result. Roots must be inner nodes that `collapse` did not make leaves.
   */
  function pack(tree, roots) {
    const { left, right, start, length, plan, boxes, bounds, order } = tree; let out = views(new Uint32Array(20 * Math.max(roots.length, 16 + (tree.used >> 2)))), nodes = roots.length, used = 0, total = 0;
    for (const x of roots) total += length[x];
    const result = new Uint32Array(total), list = [], parent = new Float32Array(6), leafSize = new Int32Array(8), pending = [];
    for (let i = roots.length - 1; i >= 0; i--) pending.push(roots[i], i);
    while (pending.length) {
      const at = pending.pop(), x = pending.pop(); list.length = 0;
      const k = plan[x * 8]; gather(tree, left[x], k, list); gather(tree, right[x], 8 - k, list);
      let inner = 0;
      for (let i = 0; i < list.length; i++) { const y = list[i], B = y < 0 ? bounds : boxes, o = (y < 0 ? ~y : y) * 6; for (let j = 0; j < 6; j++) childBoxes[i * 6 + j] = B[o + j]; leafSize[i] = y < 0 ? 1 : plan[y * 8 + 1] ? length[y] : 0; if (!leafSize[i]) inner++; }
      for (let j = 0; j < 6; j++) parent[j] = boxes[x * 6 + j];
      if ((nodes + inner) * 20 > out.words.length) { const bigger = new Uint32Array(out.words.length * 2); bigger.set(out.words); out = views(bigger); }
      writeNode(out, at, parent, list.length, leafSize, nodes, used);
      for (let s = 0; s < 8; s++) {
        const c = slots[s]; if (c < 0) continue; const y = list[c], n = leafSize[c];
        if (n) { const from = y < 0 ? ~y : start[y]; for (let i = 0; i < n; i++) result[used++] = order[from + i]; } else pending.push(y, nodes++);
      }
    }
    return { nodes: out.words.slice(0, nodes * 20), nodeCount: nodes, order: result };
  }

  /** Whole build in one go. `bounds` is not changed. */
  function build(bounds, count, primitiveCost, scale, maxLeaf) {
    if (!count) return { nodes: new Uint32Array(20), nodeCount: 1, order: new Uint32Array(0) };
    const order = new Uint32Array(count); for (let i = 0; i < count; i++) order[i] = i;
    if (count === 1) { const out = views(new Uint32Array(20)); childBoxes.set(bounds.subarray(0, 6)); writeNode(out, 0, bounds.slice(0, 6), 1, [1], 1, 0); return { nodes: out.words, nodeCount: 1, order }; }
    return pack(collapse(grow(bounds.slice(0, count * 6), order, count), primitiveCost, scale, maxLeaf), [0]);
  }

  return { split, grow, collapse, gather, writeNode, quantise, pack, build, views, slots, childBoxes };
}
