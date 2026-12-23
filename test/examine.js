// For Node and for the browser, that is why it brings its own two checks.
const ok = (x, text) => { if (!x) throw new Error(text ?? 'wrong'); }, equal = (a, b, text = 'different') => ok(a === b, `${text}: ${a} instead of ${b}`);

/** Walk the whole tree: every primitive exactly once, every box around everything below it, depth as stated, if it is. Returns the depth. */
export function examine(tree, bounds, count) {
  const { nodes, nodeCount, order, depth } = tree, bytes = new Uint8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), signed = new Int8Array(nodes.buffer, nodes.byteOffset, nodes.byteLength), floats = new Float32Array(nodes.buffer, nodes.byteOffset, nodes.length);
  const seen = new Uint8Array(count), visited = new Uint8Array(nodeCount); let deepest = 0;
  const visit = (i, level) => {
    equal(visited[i]++, 0, 'node reached twice'); deepest = Math.max(deepest, level); const w = i * 20, b = w * 4, all = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; let child = nodes[w + 4] & 0x1fffffff, largest = 0; const favourite = 7 ^ nodes[w + 4] >>> 29, inner = [];
    for (let s = 0; s < 8; s++) {
      const info = bytes[b + 24 + s]; if (!info) continue; let inside;
      if (bytes[b + 15] >> s & 1) { equal(info, 32 + 24 + s); ok(child > i, 'children stand behind their parent'); inside = visit(child++, level + 1); const e = [0, 1, 2].map(a => inside[a + 3] - inside[a]); inner[s] = Math.fround(e[0] * e[1] + e[1] * e[2] + e[2] * e[0]); largest = Math.max(largest, inner[s]); }
      else { inside = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]; for (let j = 0; j < 3; j++) if (info >> 5 + j & 1) { const p = order[nodes[w + 5] + (info & 31) + j]; equal(seen[p]++, 0, 'primitive stored twice'); for (let a = 0; a < 3; a++) { inside[a] = Math.min(inside[a], bounds[p * 6 + a]); inside[a + 3] = Math.max(inside[a + 3], bounds[p * 6 + a + 3]); } } }
      for (let a = 0; a < 3; a++) { const step = 2 ** signed[b + 12 + a], low = floats[w + a] + bytes[b + 32 + a * 8 + s] * step, high = floats[w + a] + bytes[b + 56 + a * 8 + s] * step; ok(low <= inside[a] && high >= inside[a + 3], `box too small: ${low} ${high} for ${inside[a]} ${inside[a + 3]}`); all[a] = Math.min(all[a], inside[a]); all[a + 3] = Math.max(all[a + 3], inside[a + 3]); }
    }
    if (inner.length) ok(inner[favourite] >= largest * (1 - 1e-6), 'rays for any hit start with the largest child');
    return all;
  };
  if (count) visit(0, 1); ok(seen.every(n => n === 1), 'primitive missing'); if (count) { ok(visited.every(n => n === 1), 'node unused'); if (depth !== undefined) equal(depth, deepest); } return deepest;
}
