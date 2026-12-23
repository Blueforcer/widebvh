// Every ray is traced twice on the graphics card: through the tree, and against every single triangle.
import { BvhScene, buildMesh, meshBounds, refitMesh, requiredLimits, traversalWGSL } from '../src/index.js';
import { INSTANCE_TAG } from '../src/build.js';
import { matrix, plane, random, soup, sphere } from './shapes.js';

const results = [], adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' }), device = await adapter.requestDevice({ requiredLimits: requiredLimits(adapter) }), problems = []; device.onuncapturederror = e => problems.push(e.error.message);
const buffer = (data, usage = 0x80) => { const b = device.createBuffer({ size: Math.max(16, data.byteLength ?? data), usage: usage | 0xc }); if (data.byteLength) device.queue.writeBuffer(b, 0, data); return b; };
const software = adapter.info.architecture === 'swiftshader' || adapter.isFallbackAdapter || adapter.info.isFallbackAdapter, N = software ? 1024 : 16384, WORDS = 8;

/** Rays from a cube around `center`: 8 floats each. Some run exactly along the axes. */
function makeRays(center, reach, seed = 3, inside = false) { const r = random(seed), f = new Float32Array(N * 8); for (let i = 0; i < N; i++) { for (let k = 0; k < 3; k++) { f[i * 8 + k] = center[k] + (r() - 0.5) * 2 * reach; f[i * 8 + 4 + k] = i % 16 ? r() - 0.5 : 0; } if (!(i % 16)) f[i * 8 + 4 + (i / 16 | 0) % 3] = i / 48 & 1 ? 1 : -1; f[i * 8 + 3] = 0; f[i * 8 + 7] = inside ? 1e30 : i % 5 ? 1e30 : reach; } return f; }

const SHELL = (instances, call) => /* wgsl */`
@group(1) @binding(0) var<storage, read> rays: array<BvhRay>;
@group(1) @binding(1) var<storage, read_write> out: array<vec4f>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) { let ray = rays[id.x]; ${call} }`;
const TREE = (instances, mask) => `let h = bvhClosest(ray${instances ? `, ${mask}u` : ''}); let any = bvhAny(ray${instances ? `, ${mask}u` : ''}); out[id.x * 2u] = vec4f(h.t, h.u, h.v, select(0.0, 1.0, any)); out[id.x * 2u + 1u] = vec4f(bitcast<f32>(h.triangle & 0x3fffffffu), bitcast<f32>(h.instance & 0x3fffffffu), select(0.0, dot(bvhNormal(h), normalize(ray.direction)), h.triangle != BVH_MISS), 0.0);`;
/** The same triangle test without a tree. */
const ALL = ({ instances, places, accept, mask, count }) => /* wgsl */`
var best = vec4f(ray.tMax, 0.0, 0.0, 0.0); var who = vec2u(0xffffffffu); let n = ${instances ? places : 1}u;
for (var k = 0u; k < n; k++) { ${instances ? `let I = bvhNodes[k * 5u]; if (I.x != ${INSTANCE_TAG}u || (I.w & ${mask}u) == 0u) { continue; } let X = bitcast<vec4f>(bvhNodes[k * 5u + 1u]); let Y = bitcast<vec4f>(bvhNodes[k * 5u + 2u]); let Z = bitcast<vec4f>(bvhNodes[k * 5u + 3u]); let local = bvhLocal(vec3f(dot(X.xyz, ray.origin) + X.w, dot(Y.xyz, ray.origin) + Y.w, dot(Z.xyz, ray.origin) + Z.w), vec3f(dot(X.xyz, ray.direction), dot(Y.xyz, ray.direction), dot(Z.xyz, ray.direction))); let name = I.z;` : 'let local = bvhLocal(ray.origin, ray.direction); let name = 0u;'}
  for (var i = 0u; i < ${count}u; i++) { let f = bvhTriangle(local, i); if (f.x > ray.tMin && f.x < best.x${accept ? ` && ${accept}(bvhTriangles[i * 3u].w, name, f.y, f.z)` : ''}) { best = vec4f(f, 1.0); who = vec2u(bvhTriangles[i * 3u].w, name); } } }
out[id.x * 2u] = best; out[id.x * 2u + 1u] = vec4f(bitcast<f32>(who.x & 0x3fffffffu), bitcast<f32>(who.y & 0x3fffffffu), 0.0, 0.0);`;

async function run(scene, options, extra, call, rays) {
  const module = device.createShaderModule({ code: scene.wgsl(options) + (extra ?? '') + SHELL(!!scene.maxInstances, call) }), bad = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error'); if (bad.length) throw new Error(bad.map(m => `${m.lineNum}: ${m.message}`).join('\n'));
  const l0 = device.createBindGroupLayout({ entries: scene.layoutEntries() }), l1 = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: 4, buffer: { type: 'read-only-storage' } }, { binding: 1, visibility: 4, buffer: { type: 'storage' } }] }), pipeline = await device.createComputePipelineAsync({ layout: device.createPipelineLayout({ bindGroupLayouts: [l0, l1] }), compute: { module } });
  const input = buffer(rays), out = buffer(N * WORDS * 4), read = device.createBuffer({ size: N * WORDS * 4, usage: 9 }), e = device.createCommandEncoder(), p = e.beginComputePass(); p.setPipeline(pipeline); p.setBindGroup(0, device.createBindGroup({ layout: l0, entries: scene.bindEntries() })); p.setBindGroup(1, device.createBindGroup({ layout: l1, entries: [input, out].map((buffer, binding) => ({ binding, resource: { buffer } })) })); p.dispatchWorkgroups(N / 64); p.end(); e.copyBufferToBuffer(out, 0, read, 0, N * WORDS * 4); device.queue.submit([e.finish()]);
  await read.mapAsync(1); const r = new Float32Array(read.getMappedRange().slice(0)); for (const b of [input, out, read]) b.destroy(); return r;
}

/** Compare both ways. Equal distances with different triangles are the same edge seen from two sides. */
async function check(name, scene, { rays, count, options = {}, extra, mask = 0xffffffff, least = 0.1 }) {
  const instances = !!scene.maxInstances, a = await run(scene, options, extra, TREE(instances, mask), rays), b = await run(scene, options, extra, ALL({ instances, places: scene.maxInstances * 2, mask, count, ...options }), rays), ai = new Uint32Array(a.buffer), bi = new Uint32Array(b.buffer); let differs = 0, hits = 0, first = '';
  for (let i = 0; i < N; i++) { const o = i * 8, hit = b[o + 3] === 1; hits += hit; const same = a[o] === b[o] && (a[o + 3] === 1) === hit && (hit ? ai[o + 4] === bi[o + 4] && ai[o + 5] === bi[o + 5] || a[o] === b[o] : ai[o + 4] === 0x3fffffff); if (!same && !differs++) first = `ray ${i}: tree ${[...a.subarray(o, o + 4)]} ${ai[o + 4]} ${ai[o + 5]}, all ${[...b.subarray(o, o + 4)]} ${bi[o + 4]} ${bi[o + 5]}`; }
  results.push({ name, differs, hits: hits / N, ok: !differs && hits / N >= least, first }); return a;
}

/** Nearest points: `rays` give the points, tMax how far to look. Through the tree and against every triangle in the world. */
const NEAR = (instances, mask) => `let h = bvhNearest(ray.origin, ray.tMax${instances ? `, ${mask}u` : ''}); out[id.x * 2u] = vec4f(h.t, distance(bvhPoint(h), ray.origin), 0.0, select(0.0, 1.0, h.triangle != BVH_MISS)); out[id.x * 2u + 1u] = vec4f(0.0);`;
const ALL_NEAR = ({ instances, places, mask, count }) => /* wgsl */`
var best = ray.tMax * ray.tMax; var any = 0.0;
for (var k = 0u; k < ${instances ? places : 1}u; k++) { ${instances ? `let I = bvhNodes[k * 5u]; if (I.x != ${INSTANCE_TAG}u || (I.w & ${mask}u) == 0u) { continue; } let X = bitcast<vec4f>(bvhNodes[k * 5u + 1u]); let Y = bitcast<vec4f>(bvhNodes[k * 5u + 2u]); let Z = bitcast<vec4f>(bvhNodes[k * 5u + 3u]); let local = vec3f(dot(X.xyz, ray.origin) + X.w, dot(Y.xyz, ray.origin) + Y.w, dot(Z.xyz, ray.origin) + Z.w); let back = bvhToWorld(X.xyz, Y.xyz, Z.xyz);` : 'let local = ray.origin; let back = mat3x3f(1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0);'}
  for (var i = 0u; i < ${count}u; i++) { let f = bvhTriangleNear(back * (bitcast<vec3f>(bvhTriangles[i * 3u].xyz) - local), back * (bitcast<vec3f>(bvhTriangles[i * 3u + 1u].xyz) - local), back * (bitcast<vec3f>(bvhTriangles[i * 3u + 2u].xyz) - local)); if (f.square < best) { best = f.square; any = 1.0; } } }
out[id.x * 2u] = vec4f(select(ray.tMax, sqrt(best), any > 0.0), 0.0, 0.0, any); out[id.x * 2u + 1u] = vec4f(0.0);`;
async function checkNear(name, scene, { center, reach, count, mask = 0xffffffff, limit = 1e18 }) {
  const instances = !!scene.maxInstances, points = makeRays(center, reach, 5); for (let i = 0; i < N; i++) points[i * 8 + 7] = i % 3 ? limit : reach / 8; const a = await run(scene, {}, '', NEAR(instances, mask), points), b = await run(scene, {}, '', ALL_NEAR({ instances, places: scene.maxInstances * 2, mask, count }), points); let differs = 0, hits = 0, first = '';
  for (let i = 0; i < N; i++) { const o = i * 8, near = Math.abs(a[o] - b[o]) <= 2e-6 * reach, point = !a[o + 3] || Math.abs(a[o + 1] - a[o]) <= 2e-5 * reach; hits += a[o + 3]; if (!(near && point && a[o + 3] === b[o + 3]) && !differs++) first = `point ${i}: tree ${a[o]}, its point ${a[o + 1]}, all ${b[o]}`; }
  results.push({ name: 'nearest point, ' + name, differs, hits: hits / N, ok: !differs && hits > N / 2, first });
}

const step = async (name, f) => { try { await f(); } catch (e) { results.push({ name, ok: false, first: String(e.message ?? e) }); } };
const build = g => buildMesh(g, { workers: 0 }), single = m => new BvhScene(device, { meshes: [m] });
await step('one mesh', async () => { for (const [n, g, c, r] of [['soup', soup(4000), [.5, .5, .5], .6], ['sphere', sphere(30), [0, 0, 0], 1.5], ['flat', plane(40), [20, 0, 20], 20], ['one triangle', soup(1, 1, 1), [.5, .5, .5], 1]]) { const m = build(g), s = single(m); await check(n, s, { rays: makeRays(c, r), count: m.triangleCount, least: n === 'one triangle' ? .001 : .1 }); s.destroy(); } });
await step('nearest', async () => { for (const [n, g, c, r] of [['soup', soup(4000), [.5, .5, .5], 1], ['sphere', sphere(30), [0, 0, 0], 2], ['flat', plane(40), [20, 0, 20], 25], ['one triangle', soup(1, 1, 1), [.5, .5, .5], 1]]) { const m = build(g), s = single(m); await checkNear(n, s, { center: c, reach: r, count: m.triangleCount }); s.destroy(); } });
await step('nothing', async () => { const s = single(build({ positions: new Float32Array(0) })); await check('no triangles', s, { rays: makeRays([0, 0, 0], 1), count: 0, least: 0 }); s.destroy(); });
await step('options', async () => {
  { const g = soup(4000), m = build(g), s = single(m), rays = makeRays([.5, .5, .5], .6); await check('watertight: false', s, { rays, count: m.triangleCount, options: { watertight: false } }); const a = await run(s, {}, '', TREE(false), rays), b = await run(s, { watertight: false }, '', TREE(false), rays); let n = 0; for (let i = 0; i < N; i++) if (Math.abs(a[i * 8] - b[i * 8]) > 1e-4 || Math.abs(a[i * 8 + 1] - b[i * 8 + 1]) > 1e-2 || Math.abs(a[i * 8 + 2] - b[i * 8 + 2]) > 1e-2) n++; results.push({ name: 'both triangle tests agree', ok: n < N / 1000, differs: n }); s.destroy(); }
  const m = build(sphere(30)), s = single(m), rays = makeRays([0, 0, 0], 1.5); await check('cull back', s, { rays, count: m.triangleCount, options: { cull: 'back' } }); await check('cull front', s, { rays, count: m.triangleCount, options: { cull: 'front' } });
  await check('accept', s, { rays, count: m.triangleCount, options: { accept: 'lace' }, extra: 'fn lace(triangle: u32, instance: u32, u: f32, v: f32) -> bool { return triangle % 3u != 0u && u + v < 0.9; }' }); s.destroy();
});
await step('normal', async () => { const m = build(sphere(30)), s = single(m), a = await run(s, {}, '', TREE(false), makeRays([0, 0, 0], .3, 5, true)); let wrong = 0; for (let i = 0; i < N; i++) if (!(a[i * 8 + 6] * (a[8 + 6] > 0 ? 1 : -1) > 0)) wrong++; results.push({ name: 'normals all point the same way', ok: !wrong, differs: wrong }); s.destroy(); });
await step('refit', async () => { const g = sphere(30), m = build(g), s = single(m); refitMesh(m, { ...g, positions: sphere(30, 1.7, .4).positions }); s.updateMesh(0, m); await check('refit', s, { rays: makeRays([0, 0, 0], 1.5), count: m.triangleCount }); s.destroy(); });
await step('instances', async () => {
  const r = random(11), m = build(sphere(12)), other = build(soup(300, 1, .3)); for (const n of [1, 2, 9, 60]) {
    const s = new BvhScene(device, { meshes: [m], maxInstances: n }), list = Array.from({ length: n }, (_, i) => ({ mesh: 0, matrix: matrix(r, 6), id: 1000 + i, mask: i % 3 ? 1 : 2 })); s.setInstances(list);
    for (const mask of [0xffffffff, 1]) await check(`${n} instances, mask ${mask === 1 ? 1 : 'all'}`, s, { rays: makeRays([0, 0, 0], 3), count: m.triangleCount, mask, least: n > 2 ? .01 : 0 }); if (n > 1) await checkNear(`${n} instances`, s, { center: [0, 0, 0], reach: 4, count: m.triangleCount, mask: n === 9 ? 1 : 0xffffffff }); s.destroy();
  }
  // Stretched up to thirty times along one axis and sheared: distances are still those of the world
  { const s = new BvhScene(device, { meshes: [m], maxInstances: 12 }), list = Array.from({ length: 12 }, (_, i) => { const a = matrix(r, 5), k = [.1 + r(), .1 + r() * 3, .1 + r() * .2], shear = r() * 2 - 1; return { mesh: 0, matrix: a.map((v, j) => j < 12 ? v * k[j >> 2] + (j >> 2 === 1 ? a[j - 4] * shear : 0) : v) }; }); s.setInstances(list); await checkNear('stretched and sheared', s, { center: [0, 0, 0], reach: 4, count: m.triangleCount }); await check('stretched and sheared', s, { rays: makeRays([0, 0, 0], 3), count: m.triangleCount, least: .01 }); s.destroy(); }
  // Several meshes: compared with each mesh in a scene of its own
  const both = new BvhScene(device, { meshes: [m, other], maxInstances: 8 }), list = Array.from({ length: 8 }, (_, i) => ({ mesh: i & 1, matrix: matrix(r, 4) })), rays = makeRays([0, 0, 0], 3), parts = []; both.setInstances(list); const a = await run(both, {}, '', TREE(true, 1), rays);
  for (const k of [0, 1]) { const s = new BvhScene(device, { meshes: [[m, other][k]], maxInstances: 8 }); s.setInstances(list.map((x, i) => ({ ...x, mesh: 0, id: i, i })).filter(x => (x.i & 1) === k)); parts.push(await run(s, {}, '', TREE(true, 1), rays)); s.destroy(); }
  let differs = 0; for (let i = 0; i < N; i++) if (a[i * 8] !== Math.min(parts[0][i * 8], parts[1][i * 8])) differs++; results.push({ name: 'two meshes', ok: !differs, differs }); both.setInstances([]); const none = await run(both, {}, '', TREE(true, 1), rays); results.push({ name: 'no instances', ok: none.every((v, i) => i % 8 !== 3 || v === 0) }); both.destroy();
  // Spheres inside each other, every one a little larger: the usual build would be too deep for the stack
  const small = build(sphere(4)), nest = new BvhScene(device, { meshes: [small], maxInstances: 260 }); nest.setInstances(Array.from({ length: 260 }, (_, i) => { const f = 1.2 ** i * 1e-8; return { mesh: 0, matrix: [f, 0, 0, 0, 0, f, 0, 0, 0, 0, f, 0, f / 3, 0, 0, 1] }; })); await check('260 nested instances', nest, { rays: makeRays([0, 0, 0], 1e-3), count: small.triangleCount, least: .75 }); nest.destroy();
});
await step('closed surface', async () => {
  // From inside a closed surface towards its corners and edges, where rays may slip through between two triangles
  const g = sphere(60), m = build(g), s = single(m), r = random(9), rays = new Float32Array(N * 8); for (let i = 0; i < N; i++) { const t = (r() * g.indices.length / 3 | 0) * 3, a = g.indices[t] * 3, b = g.indices[t + 1] * 3, f = i & 1 ? r() : 0, o = [0, 1, 2].map(() => (r() - .5) * .2); for (let k = 0; k < 3; k++) { rays[i * 8 + k] = o[k]; rays[i * 8 + 4 + k] = g.positions[a + k] + (g.positions[b + k] - g.positions[a + k]) * f - o[k]; } rays[i * 8 + 7] = 1e30; }
  const lost = async o => { const a = await run(s, o, '', TREE(false), rays); let n = 0; for (let i = 0; i < N; i++) if (a[i * 8] > 1e29) n++; return n; }, plain = await lost({ watertight: false }), closed = await lost({}); results.push({ name: `rays through corners and edges: ${closed} of ${N} slip through (${plain} without watertight)`, ok: closed === 0 && plain > 0 }); s.destroy();
});
await step('prefix', async () => { const s = single(build(soup(10))), module = device.createShaderModule({ code: s.wgsl() + traversalWGSL({ prefix: 'other', group: 1, instances: true }) }); const bad = (await module.getCompilationInfo()).messages.filter(m => m.type === 'error'); results.push({ name: 'two scenes in one shader', ok: !bad.length, first: bad[0]?.message }); s.destroy(); });
await step('workers', async () => { const g = sphere(150), a = build(g), b = await buildMesh(g, { workers: 4 }), c = await buildMesh(g); results.push({ name: 'workers of the browser', ok: a.nodeCount === b.nodeCount && a.nodeCount === c.nodeCount && b.triangleCount === g.indices.length / 3 }); });
await device.queue.onSubmittedWorkDone(); results.push({ name: 'no errors from WebGPU', ok: !problems.length, first: problems[0] });
document.getElementById('log').textContent = results.map(r => `${r.ok ? 'ok  ' : 'FAIL'} ${r.name}${r.hits === undefined ? '' : `, ${(100 * r.hits).toFixed(1)} % hit`}${r.ok ? '' : `, ${r.differs} differ, ${r.first}`}`).join('\n'); window.result = { adapter: `${adapter.info.vendor} ${adapter.info.architecture}`, results };
