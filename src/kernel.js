/**
 * The builder: axis-aligned boxes in, an 8-wide compressed BVH out.
 *
 * This is the version for browsers and pages that do not allow WebAssembly, and the one to read. `native/kernel.c` does
 * the same several times faster. Both make the same tree, bit for bit, which is why everything here that decides
 * something is rounded to 32 bits. Whoever changes one of them changes the other, the tests compare them.
 *
 * Everything lives inside one function without outer references, so `parallel.js` can send its source text to
 * workers. That also is why there is no import here and why constants are repeated instead of shared.
 *
 * 1. `grow`     binary tree down to single primitives. Every split for small nodes, 16 bins per axis for the rest.
 *    `replant`  if asked for: nodes in the wrong place move to where they cost least.
 * 2. `collapse` cheapest way to turn it into nodes with up to eight children (dynamic programming, Ylitie et al.
 *               2017, section 4.2). It also decides which subtrees become leaves with two or three primitives.
 * 3. `pack`     80-byte nodes: a common origin, one exponent per axis, 8 bits per child box side.
 *
 * Leaves are the primitives in the order of the tree, eight words each: lowest corner, number of the primitive, highest
 * corner, nothing. Child references in the binary tree: `>= 0` is an inner node, `< 0` is `~position` of a leaf.
 */
export function createKernel() {
  const BINS = 16, SWEEP = 12, MAX_LEAF = 3, WIDE = 13, COST = 4, PLAN = 44, f = Math.fround, SPAN = f(f(0.99999) * BINS), FLAT = f(1e-30);
  const binCount = new Int32Array(3 * BINS), binBox = new Float32Array(24 * BINS), rightCost = new Float64Array(BINS);
  const sorted = [0, 1, 2].map(() => new Int32Array(SWEEP)), keys = new Float64Array(SWEEP), suffix = new Float64Array(SWEEP + 1), moved = new Float32Array(8 * SWEEP);
  const box = new Float64Array(6);

  const emptyBox = () => { box[0] = box[1] = box[2] = Infinity; box[3] = box[4] = box[5] = -Infinity; };
  /** Half the surface area of `box`, rounded after every step. */
  const area = () => { const x = f(box[3] - box[0]), y = f(box[4] - box[1]), z = f(box[5] - box[2]); return f(f(f(x * y) + f(y * z)) + f(z * x)); };
  const extend = (b, o) => {
    if (b[o] < box[0]) box[0] = b[o]; if (b[o + 1] < box[1]) box[1] = b[o + 1]; if (b[o + 2] < box[2]) box[2] = b[o + 2];
    if (b[o + 4] > box[3]) box[3] = b[o + 4]; if (b[o + 5] > box[4]) box[4] = b[o + 5]; if (b[o + 6] > box[5]) box[5] = b[o + 6];
  };
  const areaOf = (b, i, j = i, k = i) => { emptyBox(); extend(b, i * 8); if (j !== i) extend(b, j * 8); if (k !== i) extend(b, k * 8); return area(); };
  /** The same with 64 bits, for the prices. */
  const halfArea = (b, o) => { const x = b[o + 4] - b[o], y = b[o + 5] - b[o + 1], z = b[o + 6] - b[o + 2]; return x * y + y * z + z * x; };
  const swap = (b, i, j) => { if (i !== j) for (let k = 0, p = i * 8, q = j * 8; k < 7; k++, p++, q++) { const t = b[p]; b[p] = b[q]; b[q] = t; } };

  /** Boxes with six values each as leaves, numbered from 0. */
  function load(bounds, count) {
    const leaves = new Float32Array(count * 8), numbers = new Uint32Array(leaves.buffer);
    for (let i = 0, o = 0, b = 0; i < count; i++, o += 8, b += 6) { leaves[o] = bounds[b]; leaves[o + 1] = bounds[b + 1]; leaves[o + 2] = bounds[b + 2]; numbers[o + 3] = i; leaves[o + 4] = bounds[b + 3]; leaves[o + 5] = bounds[b + 4]; leaves[o + 6] = bounds[b + 5]; }
    return leaves;
  }

  /**
   * Find the best split of the leaves [from, to), sort them accordingly and return the position of the second half.
   * Needs at least two.
   */
  function split(leaves, from, to) {
    const count = to - from;
    return count === 2 ? from + 1 : count <= 4 ? splitFew(leaves, from, count) : count <= SWEEP ? splitSmall(leaves, from, count) : splitBinned(leaves, from, to);
  }

  /** Three or four: every way to divide them, seven at most. That is less work than sorting along three axes, and finds more. */
  function splitFew(b, a, count) {
    let best = Infinity, pick = 0; const offer = (cost, i) => { if (cost < best) { best = cost; pick = i; } };
    if (count === 3) { for (let i = 0; i < 3; i++) offer(f(areaOf(b, a + i) + f(areaOf(b, a + (i + 1) % 3, a + (i + 2) % 3) * 2)), i); swap(b, a, a + pick); return a + 1; }
    for (let i = 0; i < 4; i++) offer(f(areaOf(b, a + i) + f(areaOf(b, a + (i + 1) % 4, a + (i + 2) % 4, a + (i + 3) % 4) * 3)), i);
    for (let i = 1; i < 4; i++) offer(f(f(areaOf(b, a, a + i) * 2) + f(areaOf(b, a + (i === 1 ? 2 : 1), a + (i === 3 ? 2 : 3)) * 2)), 3 + i);
    if (pick < 4) { swap(b, a, a + pick); return a + 1; }
    swap(b, a + 1, a + pick - 3); return a + 2;
  }

  /** Every split along every axis. For a handful of leaves that is cheaper than filling bins, and exact. */
  function splitSmall(leaves, from, count) {
    let best = Infinity, bestAxis = 0, bestLeft = count >> 1;
    for (let axis = 0; axis < 3; axis++) {
      const list = sorted[axis];
      for (let i = 0; i < count; i++) {
        const o = (from + i) * 8 + axis, key = f(leaves[o] + leaves[o + 4]); let j = i;
        while (j > 0 && keys[j - 1] > key) { keys[j] = keys[j - 1]; list[j] = list[j - 1]; j--; }
        keys[j] = key; list[j] = from + i;
      }
      emptyBox(); for (let i = count - 1; i > 0; i--) { extend(leaves, list[i] * 8); suffix[i] = f(area() * (count - i)); }
      emptyBox(); for (let i = 1; i < count; i++) { extend(leaves, list[i - 1] * 8); const cost = f(f(area() * i) + suffix[i]); if (cost < best) { best = cost; bestAxis = axis; bestLeft = i; } }
    }
    const list = sorted[bestAxis]; for (let i = 0; i < count; i++) for (let k = 0, s = list[i] * 8, d = i * 8; k < 7; k++) moved[d + k] = leaves[s + k];
    for (let i = 0, d = from * 8; i < count * 8; i++) leaves[d + i] = moved[i];
    return from + bestLeft;
  }

  function splitBinned(leaves, from, to) {
    const count = to - from, end = to * 8;
    // Centres are kept doubled (min + max), the factor cancels out
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let o = from * 8; o < end; o += 8) {
      const x = f(leaves[o] + leaves[o + 4]), y = f(leaves[o + 1] + leaves[o + 5]), z = f(leaves[o + 2] + leaves[o + 6]);
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; if (z < z0) z0 = z; if (z > z1) z1 = z;
    }
    const scale = extent => extent > FLAT ? f(SPAN / extent) : 0, sx = scale(f(x1 - x0)), sy = scale(f(y1 - y0)), sz = scale(f(z1 - z0));
    binCount.fill(0); for (let o = 0; o < 24 * BINS; o += 8) { binBox[o] = binBox[o + 1] = binBox[o + 2] = Infinity; binBox[o + 4] = binBox[o + 5] = binBox[o + 6] = -Infinity; }
    for (let o = from * 8; o < end; o += 8) {
      const a = leaves[o], b = leaves[o + 1], c = leaves[o + 2], d = leaves[o + 4], e = leaves[o + 5], g = leaves[o + 6];
      let i = f(f(f(a + d) - x0) * sx) | 0; binCount[i]++; i *= 8;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 4]) binBox[i + 4] = d; if (e > binBox[i + 5]) binBox[i + 5] = e; if (g > binBox[i + 6]) binBox[i + 6] = g;
      i = BINS + (f(f(f(b + e) - y0) * sy) | 0); binCount[i]++; i *= 8;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 4]) binBox[i + 4] = d; if (e > binBox[i + 5]) binBox[i + 5] = e; if (g > binBox[i + 6]) binBox[i + 6] = g;
      i = 2 * BINS + (f(f(f(c + g) - z0) * sz) | 0); binCount[i]++; i *= 8;
      if (a < binBox[i]) binBox[i] = a; if (b < binBox[i + 1]) binBox[i + 1] = b; if (c < binBox[i + 2]) binBox[i + 2] = c; if (d > binBox[i + 4]) binBox[i + 4] = d; if (e > binBox[i + 5]) binBox[i + 5] = e; if (g > binBox[i + 6]) binBox[i + 6] = g;
    }
    let best = Infinity, bestAxis = -1, bestBin = 0;
    for (let axis = 0; axis < 3; axis++) {
      if (!(axis === 0 ? sx : axis === 1 ? sy : sz)) continue;
      const first = axis * BINS; let n = 0, cost = Infinity;
      emptyBox(); for (let i = BINS - 1; i > 0; i--) { const c = binCount[first + i]; if (c) { n += c; extend(binBox, (first + i) * 8); cost = f(area() * n); } rightCost[i] = cost; }
      emptyBox(); n = 0; cost = Infinity;
      for (let i = 0; i < BINS - 1; i++) { const c = binCount[first + i]; if (c) { n += c; extend(binBox, (first + i) * 8); cost = f(area() * n); } if (n === count) break; const sum = f(cost + rightCost[i + 1]); if (sum < best) { best = sum; bestAxis = axis; bestBin = i; } }
    }
    if (bestAxis < 0) return from + (count >> 1);   // all centres coincide
    const low = bestAxis === 0 ? x0 : bestAxis === 1 ? y0 : z0, s = bestAxis === 0 ? sx : bestAxis === 1 ? sy : sz; let mid = from;
    for (let i = from; i < to; i++) { const o = i * 8 + bestAxis; const left = (f(f(f(leaves[o] + leaves[o + 4]) - low) * s) | 0) <= bestBin; swap(leaves, i, mid); if (left) mid++; }
    return mid === from || mid === to ? from + (count >> 1) : mid;
  }

  /**
   * Binary tree over all leaves, which it sorts. Parents always precede their children. A node is WIDE words: left and
   * right child, first leaf, number of leaves, then what `collapse` fills in, seven prices and eight bytes of plan.
   */
  function grow(leaves, count) {
    const size = Math.max(1, count - 1), nodes = new Int32Array(size * WIDE), boxes = new Float32Array(size * 8), stack = [0]; let used = 1; nodes[3] = count;
    const hang = (at, from, to) => { if (to - from === 1) { nodes[at] = ~from; return; } nodes[at] = used; nodes[used * WIDE + 2] = from; nodes[used * WIDE + 3] = to - from; stack.push(used++); };
    while (stack.length) { const x = stack.pop() * WIDE, from = nodes[x + 2], to = from + nodes[x + 3], mid = split(leaves, from, to); hang(x, from, mid); hang(x + 1, mid, to); }
    // Boxes from the bottom up
    for (let x = used - 1; x >= 0; x--) {
      const l = nodes[x * WIDE], r = nodes[x * WIDE + 1], A = l < 0 ? leaves : boxes, B = r < 0 ? leaves : boxes, a = (l < 0 ? ~l : l) * 8, b = (r < 0 ? ~r : r) * 8, o = x * 8;
      for (let k = 0; k < 3; k++) { const u = A[a + k], v = B[b + k], s = A[a + 4 + k], t = B[b + 4 + k]; boxes[o + k] = v < u ? v : u; boxes[o + 4 + k] = s < t ? t : s; }
    }
    return treeOf(leaves, boxes, nodes, used);
  }
  /** The arrays of a tree and other views of them. A tree of the version in C is the same, only inside its memory. */
  const treeOf = (leaves, boxes, nodes, used) => ({ leaves, boxes, nodes, used, numbers: new Uint32Array(leaves.buffer, leaves.byteOffset, leaves.length), costs: new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length), plans: new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength) });

  /**
   * `grow` splits from the top down and never comes back to an early split that turned out bad. This takes the largest
   * nodes out, one after the other, and puts each where it costs least (after Bittner, Hapala and Havran 2013). The area
   * that a node adds to all nodes above it is its cost, and the search leaves out every branch that cannot win any more.
   *
   * It needs the whole tree in one place. Everything is 64 bits wide here, there is no second version of it in C.
   */
  function replant(tree) {
    const SHARE = 0.02, ROUNDS = 3, ROOM = 4096, { nodes, boxes, leaves, numbers, used: inner } = tree, count = inner + 1, all = inner + count;
    // One numbering for both: nodes 0 to inner - 1, then the leaves. Boxes with six values each
    const box = new Float32Array(all * 6), left = new Int32Array(inner), right = new Int32Array(inner), above = new Int32Array(all).fill(-1), of = x => x < 0 ? inner + ~x : x;
    const take = (from, i, x) => { for (let k = 0; k < 3; k++) { box[x * 6 + k] = from[i * 8 + k]; box[x * 6 + 3 + k] = from[i * 8 + 4 + k]; } };
    for (let x = 0; x < inner; x++) { left[x] = of(nodes[x * WIDE]); right[x] = of(nodes[x * WIDE + 1]); above[left[x]] = above[right[x]] = x; take(boxes, x, x); } for (let i = 0; i < count; i++) take(leaves, i, inner + i);
    const own = x => { const o = x * 6, a = box[o + 3] - box[o], b = box[o + 4] - box[o + 1], c = box[o + 5] - box[o + 2]; return a * b + b * c + c * a; }, beside = x => { const p = above[x]; return left[p] === x ? right[p] : left[p]; };
    const both = (x, y) => { const o = x * 6, p = y * 6, a = Math.max(box[o + 3], box[p + 3]) - Math.min(box[o], box[p]), b = Math.max(box[o + 4], box[p + 4]) - Math.min(box[o + 1], box[p + 1]), c = Math.max(box[o + 5], box[p + 5]) - Math.min(box[o + 2], box[p + 2]); return a * b + b * c + c * a; };
    /** Boxes from x upwards, as far as they change. */
    const fit = x => { for (let same = false; x >= 0 && !same; x = above[x]) { const o = x * 6, p = left[x] * 6, q = right[x] * 6; same = true; for (let k = 0; k < 3; k++) { const a = Math.min(box[p + k], box[q + k]), b = Math.max(box[p + 3 + k], box[q + 3 + k]); if (a !== box[o + k] || b !== box[o + 3 + k]) { same = false; box[o + k] = a; box[o + 3 + k] = b; } } } };

    const gains = new Float64Array(ROOM), open = new Int32Array(ROOM), hull = new Float64Array(6);
    /** The best new neighbour for x, or -1. Climbs from its place to the root and looks into the other branch at every step. `gain`: what the nodes on the way up save without x. */
    const find = x => {
      const size = own(x), home = above[x], old = beside(x); let best = 0, goal = -1, gain = own(home), side = old, turn = home; for (let k = 0; k < 6; k++) hull[k] = box[side * 6 + k];
      for (;;) {
        gains[0] = gain; open[0] = side;
        for (let n = 1; n;) { const g = gains[--n], y = open[n]; if (g - size <= best) continue; const rest = g - both(y, x); if (rest > best) { best = rest; goal = y; } if (y < inner && n < ROOM - 2) { const next = rest + own(y); gains[n] = next; open[n++] = left[y]; gains[n] = next; open[n++] = right[y]; } }
        if (turn !== home) { for (let k = 0; k < 3; k++) { hull[k] = Math.min(hull[k], box[side * 6 + k]); hull[3 + k] = Math.max(hull[3 + k], box[side * 6 + 3 + k]); } const a = hull[3] - hull[0], b = hull[4] - hull[1], c = hull[5] - hull[2]; gain += own(turn) - (a * b + b * c + c * a); }
        if (above[turn] < 0) return goal === old || goal === home ? -1 : goal; side = beside(turn); turn = above[turn];
      }
    };
    /** Its parent moves along with x and becomes what joins it to the new neighbour. */
    const move = (x, to) => {
      const p = above[x], s = beside(x), g = above[p]; if (left[g] === p) left[g] = s; else right[g] = s; above[s] = g;
      const q = above[to]; if (left[q] === to) left[q] = p; else right[q] = p; above[p] = q; left[p] = to; right[p] = x; above[to] = above[x] = p;
      // p is under other nodes now. Even if its box comes out as before they have to grow, so nothing may count as the same here
      box[p * 6] = NaN; fit(p); fit(g);
    };
    const size = new Float64Array(all);
    for (let round = 0; round < ROUNDS; round++) {
      for (let x = 0; x < all; x++) size[x] = own(x); const least = size.slice().sort()[all - Math.ceil(all * SHARE)], list = []; for (let x = 1; x < all; x++) if (size[x] >= least) list.push(x);
      list.sort((a, b) => size[b] - size[a]); for (const x of list) { if (above[above[x]] < 0) continue; const to = find(x); if (to >= 0 && above[to] >= 0) move(x, to); }
    }

    // Back to where everything came from: parents before their children, leaves in the order of the tree
    const order = new Int32Array(inner), place = new Int32Array(inner), below = new Int32Array(all).fill(1), first = new Int32Array(all), stack = [0]; let n = 0;
    while (stack.length) { const x = stack.pop(); place[x] = n; order[n++] = x; if (right[x] < inner) stack.push(right[x]); if (left[x] < inner) stack.push(left[x]); }
    for (let i = inner - 1; i >= 0; i--) { const x = order[i]; below[x] = below[left[x]] + below[right[x]]; }
    for (let i = 0; i < inner; i++) {
      const x = order[i], l = left[x], r = right[x], w = i * WIDE; first[l] = first[x]; first[r] = first[x] + below[l]; nodes.fill(0, w, w + WIDE); nodes[w] = l < inner ? place[l] : ~first[l]; nodes[w + 1] = r < inner ? place[r] : ~first[r]; nodes[w + 2] = first[x]; nodes[w + 3] = below[x];
      for (let k = 0; k < 3; k++) { boxes[i * 8 + k] = box[x * 6 + k]; boxes[i * 8 + 4 + k] = box[x * 6 + 3 + k]; }
    }
    const old = numbers.slice(); for (let i = 0; i < count; i++) for (let k = 0, o = first[inner + i] * 8; k < 8; k++) numbers[o + k] = old[i * 8 + k];
    return tree;
  }

  /**
   * The price i of a node is that of its subtree if it may occupy up to i + 1 of its parent's eight slots, in units of
   * "area times one node visit". `scale` is one over the area of the whole scene. Byte j of the plan says how many of j
   * slots go to the left child, 0 if fewer do as well. Byte 0 is that division for the subtree as a node of its own,
   * byte 1 is 1 if it becomes a leaf.
   */
  function collapse(tree, primitiveCost, scale, maxLeaf) {
    const { used, nodes, boxes, leaves, costs, plans } = tree, L = new Float64Array(7), R = new Float64Array(7);
    for (let x = used - 1; x >= 0; x--) {
      const w = x * WIDE, l = nodes[w], r = nodes[w + 1], n = nodes[w + 3], own = halfArea(boxes, x * 8) * scale, o = w + COST, h = w * 4 + PLAN;
      if (l < 0) L.fill(halfArea(leaves, ~l * 8) * scale * primitiveCost); else for (let i = 0; i < 7; i++) L[i] = costs[l * WIDE + COST + i];
      if (r < 0) R.fill(halfArea(leaves, ~r * 8) * scale * primitiveCost); else for (let i = 0; i < 7; i++) R[i] = costs[r * WIDE + COST + i];
      let best = Infinity; for (let k = 1; k < 8; k++) { const c = L[k - 1] + R[7 - k]; if (c < best) { best = c; plans[h] = k; } }
      best += own; if (n <= maxLeaf && own * n * primitiveCost <= best) { best = own * n * primitiveCost; plans[h + 1] = 1; }
      costs[o] = best;
      for (let j = 2; j < 8; j++) { for (let k = 1; k < j; k++) { const c = L[k - 1] + R[j - k - 1]; if (c < best) { best = c; plans[h + j] = k; } } costs[o + j - 1] = best; }
    }
    return tree;
  }

  /** Append to `list` the at most `slots` nodes that subtree x contributes to its parent. */
  function gather(tree, x, slots, list) {
    const h = x * WIDE * 4 + PLAN; if (x >= 0) while (slots > 1 && !tree.plans[h + slots]) slots--;
    if (x < 0 || slots < 2) { list.push(x); return; }
    const k = tree.plans[h + slots]; gather(tree, tree.nodes[x * WIDE], k, list); gather(tree, tree.nodes[x * WIDE + 1], slots - k, list);
  }
  /** Number of primitives if x is a leaf of the wide tree, 0 if it is a node of it. */
  const sizeOf = ({ nodes, plans }, x) => x < 0 ? 1 : plans[x * WIDE * 4 + PLAN + 1] ? nodes[x * WIDE + 3] : 0;
  const firstLeaf = ({ nodes }, x) => x < 0 ? ~x : nodes[x * WIDE + 2];

  /** The whole tree over some leaves, two at least. */
  const tree = (leaves, primitiveCost, scale, maxLeaf = MAX_LEAF, better = false) => { const t = grow(leaves, leaves.length / 8); return collapse(better ? replant(t) : t, primitiveCost, scale, maxLeaf); };
  const SIDES = [0, 1, 2, 4, 5, 6];
  /** What a tree costs its parent, for 1 to 7 slots, and its box. */
  const summary = ({ costs, boxes }) => ({ cost: Array.from(costs.subarray(COST, COST + 7)), box: SIDES.map(k => boxes[k]) });
  /** What it hands up if it gets `slots` slots: for each node its reference, leaf size, box and leaf primitives. Null if fewer do as well. */
  function offer(tree, slots) {
    if (slots > 1 && !tree.plans[PLAN + slots]) return null; const refs = []; gather(tree, 0, slots, refs);
    return refs.map(x => { const b = x < 0 ? tree.leaves : tree.boxes, o = (x < 0 ? ~x : x) * 8, size = sizeOf(tree, x), from = firstLeaf(tree, x); return { ref: x, size, box: SIDES.map(k => b[o + k]), primitives: Array.from({ length: size }, (_, i) => tree.numbers[(from + i) * 8 + 3]) }; });
  }

  const match = new Float64Array(64), slotOf = new Int32Array(8);
  /**
   * Distribute children over the eight slots so that a ray of any direction meets them roughly front to back: slot s
   * suits a child on the side of high x, y, z if s & 4, s & 2, s & 1 are set, and of low ones if not.
   */
  function assignSlots(count, childBoxes, parent, slots) {
    const cx = f(parent[0] + parent[3]), cy = f(parent[1] + parent[4]), cz = f(parent[2] + parent[5]);
    for (let i = 0; i < count; i++) {
      const o = i * 6, x = f(f(childBoxes[o] + childBoxes[o + 3]) - cx), y = f(f(childBoxes[o + 1] + childBoxes[o + 4]) - cy), z = f(f(childBoxes[o + 2] + childBoxes[o + 5]) - cz);
      for (let s = 0; s < 8; s++) match[i * 8 + s] = f(f((s & 4 ? -x : x) + (s & 2 ? -y : y)) + (s & 1 ? -z : z));
      slotOf[i] = -1;
    }
    slots.fill(-1);
    for (let round = 0; round < count; round++) {
      let best = Infinity, child = -1, slot = -1;
      for (let i = 0; i < count; i++) { if (slotOf[i] >= 0) continue; for (let s = 0; s < 8; s++) if (slots[s] < 0 && (child < 0 || match[i * 8 + s] < best)) { best = match[i * 8 + s]; child = i; slot = s; } }
      slotOf[child] = slot; slots[slot] = child;
    }
  }

  const slots = new Int32Array(8), childBoxes = new Float32Array(48);
  /**
   * Write one node with `count` children. Their boxes stand in `childBoxes`, `leafSize[i]` is the number of primitives
   * of child i, 0 for an inner node. Afterwards `slots` tells which child went into which slot.
   *
   * The number of the first child shares its word with the largest inner child, in the upper three bits as 7 ^ slot. Rays
   * that only want to know whether anything is in the way go there first: that is where they most likely find something.
   */
  function writeNode(out, at, parent, count, leafSize, firstChild, firstPrimitive) {
    const { words, bytes } = out, w = at * 20, b = w * 4; assignSlots(count, childBoxes, parent, slots);
    let innerMask = 0, primitives = 0, largest = -1, turn = 0;
    for (let s = 0; s < 8; s++) {
      const c = slots[s]; if (c < 0) continue; const n = leafSize[c];
      if (n) { bytes[b + 24 + s] = ((1 << n) - 1) << 5 | primitives; primitives += n; continue; }
      innerMask |= 1 << s; bytes[b + 24 + s] = 1 << 5 | (24 + s); for (let k = 0; k < 6; k++) box[k] = childBoxes[c * 6 + k]; const size = area(); if (size > largest) { largest = size; turn = 7 ^ s; }
    }
    words[w + 4] = (firstChild | turn << 29) >>> 0; words[w + 5] = firstPrimitive; bytes[b + 15] = innerMask; quantise(out, at, parent, taken(slots), slots);
  }

  const filledSlots = new Int32Array(8), taken = slots => { for (let s = 0; s < 8; s++) filledSlots[s] = slots[s] < 0 ? 0 : 1; return filledSlots; };
  const float = new Float32Array(1), bits = new Uint32Array(float.buffer), MARGIN = f(1e-3);
  /**
   * Origin, exponents and child boxes of node `at`. `filled[s]` is 0 for an empty slot. The box of slot s stands in
   * `childBoxes` at `where[s]`, or at s itself.
   */
  function quantise({ bytes, floats }, at, parent, filled, where) {
    const w = at * 20, b = w * 4;
    for (let axis = 0; axis < 3; axis++) {
      floats[w + axis] = parent[axis]; const origin = floats[w + axis];
      // Smallest power of two that is large enough. 254 instead of 255 leaves room for the margin below
      float[0] = Math.max(f(parent[axis + 3] - origin), FLAT) / 254; const exponent = (bits[0] >>> 23) - 127 + (bits[0] & 0x7fffff ? 1 : 0), inverse = 2 ** -exponent; bytes[b + 12 + axis] = exponent & 255;
      for (let s = 0; s < 8; s++) {
        if (!filled[s]) continue; const c = (where ? where[s] : s) * 6 + axis;
        const low = Math.floor(f(f(f(childBoxes[c] - origin) * inverse) - MARGIN)), high = Math.ceil(f(f(f(childBoxes[c + 3] - origin) * inverse) + MARGIN));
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
    const { nodes: binary, plans, boxes, leaves, numbers } = tree; let out = views(new Uint32Array(20 * Math.max(roots.length, 16 + (tree.used >> 2)))), nodes = roots.length, used = 0, total = 0;
    for (const x of roots) total += binary[x * WIDE + 3];
    const result = new Uint32Array(total), list = [], parent = new Float32Array(6), leafSize = new Int32Array(8), pending = [];
    for (let i = roots.length - 1; i >= 0; i--) pending.push(roots[i], i);
    while (pending.length) {
      const at = pending.pop(), x = pending.pop(), k = plans[x * WIDE * 4 + PLAN]; list.length = 0; gather(tree, binary[x * WIDE], k, list); gather(tree, binary[x * WIDE + 1], 8 - k, list);
      let inner = 0;
      for (let i = 0; i < list.length; i++) { const y = list[i], B = y < 0 ? leaves : boxes, o = (y < 0 ? ~y : y) * 8; for (let j = 0; j < 3; j++) { childBoxes[i * 6 + j] = B[o + j]; childBoxes[i * 6 + 3 + j] = B[o + 4 + j]; } if (!(leafSize[i] = sizeOf(tree, y))) inner++; }
      for (let j = 0; j < 3; j++) { parent[j] = boxes[x * 8 + j]; parent[3 + j] = boxes[x * 8 + 4 + j]; }
      if ((nodes + inner) * 20 > out.words.length) { const bigger = new Uint32Array(out.words.length * 2); bigger.set(out.words); out = views(bigger); }
      writeNode(out, at, parent, list.length, leafSize, nodes, used);
      for (let s = 0; s < 8; s++) { const c = slots[s]; if (c < 0) continue; const y = list[c], n = leafSize[c]; if (n) { const from = firstLeaf(tree, y); for (let i = 0; i < n; i++) result[used++] = numbers[(from + i) * 8 + 3]; } else pending.push(y, nodes++); }
    }
    return { nodes: out.words.slice(0, nodes * 20), nodeCount: nodes, order: result };
  }

  /** Whole build in one go. `bounds` is not changed. `better`: with `replant`. */
  function build(bounds, count, primitiveCost, scale, maxLeaf, better) {
    if (!count) return { nodes: new Uint32Array(20), nodeCount: 1, order: new Uint32Array(0) };
    if (count === 1) { const out = views(new Uint32Array(20)); childBoxes.set(bounds.subarray(0, 6)); writeNode(out, 0, bounds.slice(0, 6), 1, [1], 1, 0); return { nodes: out.words, nodeCount: 1, order: new Uint32Array(1) }; }
    return pack(tree(load(bounds, count), primitiveCost, scale, maxLeaf, better), [0]);
  }

  /** Two halves of some leaves, each in memory of its own so that it can be moved to another thread. */
  const halves = leaves => { const mid = split(leaves, 0, leaves.length / 8) * 8; return [leaves.slice(0, mid), leaves.slice(mid)]; };

  return { load, halves, treeOf, replant, tree, summary, offer, pack, build, writeNode, quantise, views, slots, childBoxes };
}
