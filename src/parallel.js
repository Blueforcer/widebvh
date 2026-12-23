import { createKernel } from './kernel.js';

/**
 * The same tree as `kernel.build`, made by several workers.
 *
 * A task is a slice of the primitives. Large slices are split once and come back as two halves, which any free
 * worker takes on. Small ones become a complete subtree that stays in its worker; only its prices and the nodes it
 * would hand up to its parent return. With these the main thread finishes the few nodes above the subtrees, then
 * every worker packs what hangs below. Slices are moved, never copied between threads, so no SharedArrayBuffer and
 * no special headers are needed.
 */

/** Runs in the worker. Self-contained apart from `createKernel`, see `workerSource`. */
function serve(createKernel) {
  const kernel = createKernel(), trees = new Map();
  /** What subtree x hands up if it gets `slots` slots: per node its reference, leaf size, box and leaf primitives. */
  const offer = (tree, slots) => {
    const refs = []; kernel.gather(tree, 0, slots, refs);
    return refs.map(y => {
      const box = y < 0 ? tree.bounds : tree.boxes, o = (y < 0 ? ~y : y) * 6, size = y < 0 ? 1 : tree.plan[y * 8 + 1] ? tree.length[y] : 0, from = y < 0 ? ~y : tree.start[y];
      return { ref: y, size, box: Array.from(box.subarray(o, o + 6)), primitives: Array.from(tree.order.subarray(from, from + size)) };
    });
  };
  self.onmessage = ({ data: m }) => {
    if (m.type === 'split') {
      const { bounds, order } = m, count = order.length, mid = kernel.split(bounds, order, 0, count);
      const a = [bounds.slice(0, mid * 6), order.slice(0, mid)], b = [bounds.slice(mid * 6), order.slice(mid)];
      self.postMessage({ halves: [a, b] }, [a[0].buffer, a[1].buffer, b[0].buffer, b[1].buffer]);
    } else if (m.type === 'subtree') {
      const tree = kernel.collapse(kernel.grow(m.bounds, m.order, m.order.length), m.primitiveCost, m.scale); trees.set(m.id, tree);
      const offers = []; for (let j = 1; j < 8; j++) offers.push(j > 1 && !tree.plan[j] ? null : offer(tree, j));
      self.postMessage({ box: Array.from(tree.boxes.subarray(0, 6)), cost: Array.from(tree.cost.subarray(0, 7)), offers });
    } else {
      const r = kernel.pack(trees.get(m.id), m.roots); trees.delete(m.id); self.postMessage(r, [r.nodes.buffer, r.order.buffer]);
    }
  };
}

/** Source text of the worker, for pages that must serve it themselves because of their content security policy. */
export const workerSource = () => `(${serve})(${createKernel});`;

const defaultWorker = () => { const url = URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' })), worker = new Worker(url); setTimeout(() => URL.revokeObjectURL(url), 10000); return worker; };

/** One worker with promises instead of messages. */
class Hand {
  constructor(worker) { this.worker = worker; this.open = []; worker.onmessage = e => this.open.shift()(e.data); this.dead = new Promise((_, no) => { worker.onerror = e => { e.preventDefault?.(); no(new Error(e.message || 'Worker failed')); }; worker.onmessageerror = () => no(new Error('Worker message failed')); }); this.dead.catch(() => {}); }
  /** Questions to one worker are answered one after the other, in the order they were asked. */
  ask(message, transfer = []) { return Promise.race([this.dead, new Promise(done => { this.open.push(done); this.worker.postMessage(message, transfer); })]); }
}

export async function buildParallel(bounds, count, { primitiveCost, scale, workers, createWorker = defaultWorker }) {
  const hands = Array.from({ length: workers }, () => new Hand(createWorker()));
  try {
    const kernel = createKernel(), order = new Uint32Array(count); for (let i = 0; i < count; i++) order[i] = i;
    // ---- split down to subtrees; `top` are the nodes above them, `null` until known ----
    const target = Math.max(4096, Math.ceil(count / (workers * 4))), top = [], subtrees = [];
    const idle = [...hands], queue = [{ bounds: bounds.slice(0, count * 6), order, parent: -1, side: 0 }]; let running = 0, finish, fail;
    const finished = new Promise((yes, no) => { finish = yes; fail = no; });
    const hang = (task, ref) => { if (task.parent >= 0) top[task.parent][task.side ? 'right' : 'left'] = ref; };
    const next = () => {
      // Largest first, the long tasks must not be the last ones
      queue.sort((a, b) => a.order.length - b.order.length);
      while (queue.length && idle.length) {
        const task = queue.pop(), hand = idle.pop(), large = task.order.length > target; running++; let id = -1;
        if (large) { id = top.length; top.push({ left: null, right: null, length: task.order.length }); hang(task, { top: id }); }
        else { id = subtrees.length; subtrees.push({ hand, length: task.order.length }); hang(task, { tree: id }); }
        hand.ask({ type: large ? 'split' : 'subtree', id, bounds: task.bounds, order: task.order, primitiveCost, scale }, [task.bounds.buffer, task.order.buffer]).then(r => {
          running--; idle.push(hand);
          if (large) r.halves.forEach(([b, o], side) => queue.push({ bounds: b, order: o, parent: id, side })); else Object.assign(subtrees[id], r);
          if (queue.length) next(); else if (!running) finish();
        }, fail);
      }
    };
    next(); await finished;

    // ---- the nodes above: same prices as in the kernel, parents come before their children ----
    const area = b => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return (x * y + y * z + z * x) * scale; }, of = ref => 'tree' in ref ? subtrees[ref.tree] : top[ref.top];
    for (let i = top.length - 1; i >= 0; i--) {
      const x = top[i], l = of(x.left), r = of(x.right), box = l.box.map((v, k) => k < 3 ? Math.min(v, r.box[k]) : Math.max(v, r.box[k])); x.box = box; x.plan = new Array(8).fill(0); x.cost = [];
      let best = Infinity; for (let k = 1; k < 8; k++) { const c = l.cost[k - 1] + r.cost[7 - k]; if (c < best) { best = c; x.plan[0] = k; } }
      best += area(box); x.cost.push(best);
      for (let j = 2; j < 8; j++) { for (let k = 1; k < j; k++) { const c = l.cost[k - 1] + r.cost[j - k - 1]; if (c < best) { best = c; x.plan[j] = k; } } x.cost.push(best); }
    }
    /** Children of a node above, either further nodes above or what a subtree offered. */
    const gather = (ref, slots, list) => {
      if ('tree' in ref) { const o = subtrees[ref.tree].offers; while (!o[slots - 1]) slots--; for (const c of o[slots - 1]) list.push({ ...c, tree: ref.tree }); return; }
      const x = top[ref.top]; while (slots > 1 && !x.plan[slots]) slots--;
      if (slots < 2) { list.push({ top: ref.top, size: 0, box: x.box }); return; }
      gather(x.left, x.plan[slots], list); gather(x.right, slots - x.plan[slots], list);
    };
    // Nodes above are written first, roots of subtrees get their place there and their contents later
    const head = [], headOrder = [], roots = subtrees.map(() => ({ refs: [], places: [] })), pending = [{ top: 0, at: 0 }]; let used = 1;
    if (!top.length) { roots[0].refs.push(0); roots[0].places.push(0); pending.length = 0; }
    while (pending.length) {
      const { top: i, at } = pending.pop(), x = top[i], list = [], k = x.plan[0]; gather(x.left, k, list); gather(x.right, 8 - k, list);
      const out = kernel.views(new Uint32Array(20)); list.forEach((c, j) => kernel.childBoxes.set(c.box, j * 6));
      kernel.writeNode(out, 0, Float32Array.from(x.box), list.length, list.map(c => c.size), used, headOrder.length); head.push({ at, words: out.words });
      for (const s of kernel.slots) { if (s < 0) continue; const c = list[s]; if (c.size) headOrder.push(...c.primitives); else if ('top' in c) pending.push({ top: c.top, at: used++ }); else { roots[c.tree].refs.push(c.ref); roots[c.tree].places.push(used++); } }
    }

    // ---- everything below, and all of it into one array ----
    const parts = await Promise.all(subtrees.map(async (t, id) => roots[id].refs.length ? t.hand.ask({ type: 'pack', id, roots: roots[id].refs }) : null));
    let nodeCount = used; for (let i = 0; i < parts.length; i++) if (parts[i]) nodeCount += parts[i].nodeCount - roots[i].refs.length;
    const nodes = new Uint32Array(nodeCount * 20), result = new Uint32Array(count); for (const h of head) nodes.set(h.words, h.at * 20);
    result.set(headOrder); let at = used, primitives = headOrder.length;
    parts.forEach((p, i) => {
      if (!p) return; const n = roots[i].refs.length, shift = at - n, w = p.nodes; for (let o = 0; o < w.length; o += 20) { w[o + 4] += shift; w[o + 5] += primitives; }
      roots[i].places.forEach((place, k) => nodes.set(w.subarray(k * 20, k * 20 + 20), place * 20)); nodes.set(w.subarray(n * 20), at * 20); result.set(p.order, primitives); at += p.nodeCount - n; primitives += p.order.length;
    });
    return { nodes, nodeCount, order: result };
  } finally { for (const h of hands) h.worker.terminate(); }
}
