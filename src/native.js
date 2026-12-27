import { WASM } from './wasm.js';

/**
 * The builder in WebAssembly, `native/kernel.c`, with the same functions as the one in kernel.js. Where a browser or
 * the security policy of a page does not allow WebAssembly, the one in JavaScript does the work, with the same result.
 */

let compiled;
/** The compiled module, or null if there cannot be one. It can be sent to workers, which saves them the compiling. */
export function nativeModule() {
  if (compiled === undefined) try { compiled = new WebAssembly.Module(Uint8Array.from(atob(WASM), c => c.charCodeAt(0))); } catch { compiled = null; }
  return compiled;
}

/** Self-contained like `createKernel`, which made `kernel`, because workers get it as text. */
export function createNative(module, kernel) {
  if (!module) return kernel;
  // The first page belongs to the stack of the C code. Behind it the head of the tree, the roots to pack and the arrays
  const PAGE = 65536, TREE = PAGE, ROOTS = PAGE + 32, LEAVES = PAGE + 64, KEEP = 64 << 20; let spare = null;

  /** Memory for `count` leaves and all that becomes of them, or for the leaves alone. Null if there is not that much. */
  function take(count, alone) {
    const boxes = LEAVES + 32 * count, nodes = boxes + 32 * count, stack = nodes + 52 * count, order = stack + 8 * count, out = Math.ceil((order + 4 * count) / 16) * 16, pages = Math.ceil((alone ? boxes : out + 24 * count + 1024) / PAGE);
    try {
      let m = spare; spare = null;
      if (!m) { const memory = new WebAssembly.Memory({ initial: pages }); m = { memory, run: new WebAssembly.Instance(module, { env: { memory } }).exports }; }
      const more = pages - m.memory.buffer.byteLength / PAGE; if (more > 0) m.memory.grow(more);
      const { buffer } = m.memory; new Uint32Array(buffer, TREE, 5).set([count, 0, LEAVES, boxes, nodes]); return { ...m, buffer, count, boxes, nodes, stack, order, out };
    } catch { return null; }
  }
  /** One memory is kept for the next build, unless it is large. */
  const give = ({ memory, run }) => { if (memory.buffer.byteLength <= KEEP) spare = { memory, run }; };
  /** The tree inside the memory as the version in JavaScript knows it. */
  const view = m => kernel.treeOf(new Float32Array(m.buffer, LEAVES, m.count * 8), new Float32Array(m.buffer, m.boxes, m.count * 8), new Int32Array(m.buffer, m.nodes, m.count * 13), new Int32Array(m.buffer, TREE, 2)[1]);
  const grow = (m, primitiveCost, scale, maxLeaf = 3, better = false) => { m.run.grow(TREE, m.stack); if (better) kernel.replant(view(m)); m.run.collapse(TREE, primitiveCost, scale, maxLeaf); };
  function write(m, roots, total) {
    new Int32Array(m.buffer, ROOTS, roots.length).set(roots); const nodeCount = m.run.pack(TREE, ROOTS, roots.length, m.order, m.stack, m.out); if (!nodeCount) throw new RangeError('Not enough memory for the tree');
    const { buffer } = m.memory, nodes = new Uint32Array(buffer, m.out, nodeCount * 20).slice(), order = new Uint32Array(buffer, m.order, total).slice(); give(m); return { nodes, nodeCount, order };
  }

  function halves(leaves) {
    const count = leaves.length / 8, m = take(count, true); if (!m) return kernel.halves(leaves);
    const inside = new Float32Array(m.buffer, LEAVES, count * 8); inside.set(leaves); const mid = m.run.split(LEAVES, 0, count) * 8, result = [inside.slice(0, mid), inside.slice(mid)]; give(m); return result;
  }
  function tree(leaves, primitiveCost, scale, maxLeaf, better) {
    const m = take(leaves.length / 8); if (!m) return kernel.tree(leaves, primitiveCost, scale, maxLeaf, better);
    new Float32Array(m.buffer, LEAVES, leaves.length).set(leaves); grow(m, primitiveCost, scale, maxLeaf, better); return { ...view(m), m };
  }
  const pack = (tree, roots) => tree.m ? write(tree.m, roots, roots.reduce((sum, x) => sum + tree.nodes[x * 13 + 3], 0)) : kernel.pack(tree, roots);
  function build(bounds, count, primitiveCost, scale, maxLeaf, better) {
    const m = count > 1 && take(count); if (!m) return kernel.build(bounds, count, primitiveCost, scale, maxLeaf, better);
    new Float32Array(m.buffer, m.out, count * 6).set(bounds.subarray(0, count * 6)); m.run.load(m.out, LEAVES, count); grow(m, primitiveCost, scale, maxLeaf, better); return write(m, [0], count);
  }
  return { ...kernel, halves, tree, pack, build };
}
