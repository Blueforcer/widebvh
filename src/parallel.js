import { createKernel } from './kernel.js';
import { createNative, nativeModule } from './native.js';

/**
 * The same tree as `kernel.build`, made by several workers.
 *
 * A task is a slice of the primitives. Large slices are split once and come back as two halves, which any free
 * worker takes on. Small ones become a complete subtree that stays in its worker; only its prices and the nodes it
 * would hand up to its parent return. With these the main thread finishes the few nodes above the subtrees, then
 * every worker packs what hangs below. Slices are moved, never copied between threads, so no SharedArrayBuffer and
 * no special headers are needed.
 */

/** Runs in the worker. Self-contained apart from what it is given, see `workerSource`. */
function serve(createKernel, createNative) {
  const trees = new Map(); let kernel;
  self.onmessage = ({ data: m }) => {
    if (m.type === 'start') kernel = createNative(m.module, createKernel());
    else if (m.type === 'split') { const halves = kernel.halves(m.leaves); self.postMessage({ halves }, halves.map(h => h.buffer)); }
    else if (m.type === 'subtree') { const tree = kernel.tree(m.leaves, m.primitiveCost, m.scale); trees.set(m.id, tree); self.postMessage({ ...kernel.summary(tree), offers: [1, 2, 3, 4, 5, 6, 7].map(slots => kernel.offer(tree, slots)) }); }
    else if (m.type === 'whole') { const r = kernel.build(m.bounds, m.count, m.primitiveCost, m.scale, undefined, true); self.postMessage(r, [r.nodes.buffer, r.order.buffer]); }
    else { const r = kernel.pack(trees.get(m.id), m.roots); trees.delete(m.id); self.postMessage(r, [r.nodes.buffer, r.order.buffer]); }
  };
}

/** Source text of the worker, for pages that must serve it themselves because of their content security policy. */
export const workerSource = () => `(${serve})(${createKernel}, ${createNative});`;

const defaultWorker = () => { const url = URL.createObjectURL(new Blob([workerSource()], { type: 'text/javascript' })), worker = new Worker(url); setTimeout(() => URL.revokeObjectURL(url), 10000); return worker; };

/** One worker with promises instead of messages. */
class Hand {
  constructor(worker) { this.worker = worker; this.open = []; worker.postMessage({ type: 'start', module: nativeModule() }); worker.onmessage = e => this.open.shift()(e.data); this.dead = new Promise((_, no) => { worker.onerror = e => { e.preventDefault?.(); no(new Error(e.message || 'Worker failed')); }; worker.onmessageerror = () => no(new Error('Worker message failed')); }); this.dead.catch(() => {}); }
  /** Questions to one worker are answered one after the other, in the order they were asked. */
  ask(message, transfer = []) { return Promise.race([this.dead, new Promise(done => { this.open.push(done); this.worker.postMessage(message, transfer); })]); }
}

/** A tree with `replant`, which needs all of it in one place: one worker does everything, and the page does not wait. */
export async function buildBetter(bounds, count, { primitiveCost, scale, createWorker = defaultWorker }) {
  const hand = new Hand(createWorker()), own = bounds.slice(0, count * 6);
  try { return await hand.ask({ type: 'whole', bounds: own, count, primitiveCost, scale }, [own.buffer]); } finally { hand.worker.terminate(); }
}

export async function buildParallel(bounds, count, { primitiveCost, scale, workers, createWorker = defaultWorker }) {
  const hands = Array.from({ length: workers }, () => new Hand(createWorker()));
  try {
    const kernel = createKernel();
    // ---- split down to subtrees; `top` are the nodes above them, `null` until known ----
    const target = Math.max(4096, Math.ceil(count / (workers * 4))), top = [], subtrees = [];
    const idle = [...hands], queue = [{ leaves: kernel.load(bounds, count), parent: -1, side: 0 }]; let running = 0, finish, fail;
    const finished = new Promise((yes, no) => { finish = yes; fail = no; });
    const hang = (task, ref) => { if (task.parent >= 0) top[task.parent][task.side ? 'right' : 'left'] = ref; };
    const next = () => {
      // Largest first, the long tasks must not be the last ones
      queue.sort((a, b) => a.leaves.length - b.leaves.length);
      while (queue.length && idle.length) {
        const task = queue.pop(), hand = idle.pop(), length = task.leaves.length / 8, large = length > target; running++; let id = -1;
        if (large) { id = top.length; top.push({ left: null, right: null }); hang(task, { top: id }); }
        else { id = subtrees.length; subtrees.push({ hand }); hang(task, { tree: id }); }
        hand.ask({ type: large ? 'split' : 'subtree', id, leaves: task.leaves, primitiveCost, scale }, [task.leaves.buffer]).then(r => {
          running--; idle.push(hand);
          if (large) r.halves.forEach((leaves, side) => queue.push({ leaves, parent: id, side })); else Object.assign(subtrees[id], r);
          if (queue.length) next(); else if (!running) finish();
        }, fail);
      }
    };
    next(); await finished;

    // ---- the nodes above: same prices as in the kernel, parents come before their children ----
    const area = b => { const x = b[3] - b[0], y = b[4] - b[1], z = b[5] - b[2]; return (x * y + y * z + z * x) * scale; }, f = Math.fround, of = ref => 'tree' in ref ? subtrees[ref.tree] : top[ref.top];
    for (let i = top.length - 1; i >= 0; i--) {
      const x = top[i], l = of(x.left), r = of(x.right), box = l.box.map((v, k) => k < 3 ? Math.min(v, r.box[k]) : Math.max(v, r.box[k])); x.box = box; x.plan = new Array(8).fill(0); x.cost = [];
      let best = Infinity; for (let k = 1; k < 8; k++) { const c = l.cost[k - 1] + r.cost[7 - k]; if (c < best) { best = c; x.plan[0] = k; } }
      best += area(box); x.cost.push(f(best));
      for (let j = 2; j < 8; j++) { for (let k = 1; k < j; k++) { const c = l.cost[k - 1] + r.cost[j - k - 1]; if (c < best) { best = c; x.plan[j] = k; } } x.cost.push(f(best)); }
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
