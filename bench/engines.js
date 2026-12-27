/**
 * What is compared. Every engine gets the same scene, `{ meshes, instances }`, and offers `run(kind, times)`: a function that traces the
 * shared rays that many times in a row and returns the milliseconds the graphics card needed for one of them, and `read(kind)`: the answers.
 */
import { buildMesh, BvhBuilder, BvhScene, traversalWGSL } from '../src/index.js';

export const COUNT = 1 << 20;
/**
 * How often in a row `run` has to be done to fill 40 ms. A graphics card slows down as soon as it has little to do: a Radeon RX 9070 XT
 * takes twice as long for the same rays if there is a pause after every millisecond, and a tenth of a second of work to get going again.
 */
export async function often(run) { let n = 1; for (let i = 0; i < 4; i++) n = Math.max(1, Math.min(1000, Math.round(40 / await run(n)))); return n; }
const SHELL = /* wgsl */`
struct Kind { base: u32, any: u32, first: u32, spare: u32 }
@group(1) @binding(0) var<storage, read> RAYS: array<vec4f>;
@group(1) @binding(1) var<storage, read_write> OUT: array<f32>;
@group(1) @binding(2) var<uniform> KIND: Kind;
@compute @workgroup_size(64) fn closest_main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) n: vec3u) { let i = KIND.first + id.y * n.x * 64u + id.x; let a = RAYS[(KIND.base + i) * 2u]; let b = RAYS[(KIND.base + i) * 2u + 1u]; OUT[i] = benchClosest(a, b); }
@compute @workgroup_size(64) fn any_main(@builtin(global_invocation_id) id: vec3u, @builtin(num_workgroups) n: vec3u) { let i = KIND.first + id.y * n.x * 64u + id.x; let a = RAYS[(KIND.base + i) * 2u]; let b = RAYS[(KIND.base + i) * 2u + 1u]; OUT[i] = select(0.0, 1.0, benchAny(a, b)); }`;

/** Runs plain WGSL on a plain device. `kinds`: number of the first ray, and whether any hit is enough. */
export class Direct {
  /** parts: a small card may need seconds for all rays at once, and Windows ends whatever keeps it busy for that long. */
  constructor(device, rays, kinds, parts = 1) {
    this.parts = parts;
    this.d = device; this.rays = rays; this.kinds = kinds; const s = i => ({ binding: i, visibility: 4, buffer: { type: ['read-only-storage', 'storage', 'uniform'][i] } }); this.l1 = device.createBindGroupLayout({ entries: [0, 1, 2].map(s) }); this.out = device.createBuffer({ size: COUNT * 4, usage: 0x84 }); this.copy = device.createBuffer({ size: COUNT * 4, usage: 9 });
    this.set = device.createQuerySet({ type: 'timestamp', count: 2 * parts }); this.resolve = device.createBuffer({ size: 16 * parts, usage: 0x204 }); this.back = device.createBuffer({ size: 16 * parts, usage: 9 });
    this.bind = kinds.map(k => Array.from({ length: parts }, (_, i) => { const u = device.createBuffer({ size: 16, usage: 0x48 }); device.queue.writeBuffer(u, 0, new Uint32Array([k.base, k.any, COUNT / parts * i, 0])); return device.createBindGroup({ layout: this.l1, entries: [rays, this.out, u].map((buffer, binding) => ({ binding, resource: { buffer } })) }); }));
  }
  async engine(name, code, buffers, info) {
    const d = this.d, l0 = d.createBindGroupLayout({ entries: buffers.map((_, binding) => ({ binding, visibility: 4, buffer: { type: 'read-only-storage' } })) }), module = d.createShaderModule({ code: code + SHELL }), bad = (await module.getCompilationInfo()).messages.find(m => m.type === 'error'); if (bad) throw new Error(`${name}: ${bad.lineNum} ${bad.message}`);
    const layout = d.createPipelineLayout({ bindGroupLayouts: [l0, this.l1] }), t = performance.now(), P = await Promise.all(['closest_main', 'any_main'].map(entryPoint => d.createComputePipelineAsync({ layout, compute: { module, entryPoint } }))), g0 = d.createBindGroup({ layout: l0, entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })) }), n = COUNT / this.parts / 64, side = Math.ceil(n / 65535) > 1 ? 256 : 1;
    const pass = (p, k, i, times) => { p.setPipeline(P[this.kinds[k].any ? 1 : 0]); p.setBindGroup(0, g0); p.setBindGroup(1, this.bind[k][i]); for (let j = 0; j < times; j++) p.dispatchWorkgroups(n / side, side); };
    const go = async (k, copy, times = 1) => { let e; for (let i = 0; i < this.parts; i++) { if (e) { d.queue.submit([e.finish()]); await d.queue.onSubmittedWorkDone(); } e = d.createCommandEncoder(); const p = e.beginComputePass({ timestampWrites: { querySet: this.set, beginningOfPassWriteIndex: 2 * i, endOfPassWriteIndex: 2 * i + 1 } }); pass(p, k, i, times); p.end(); } e.resolveQuerySet(this.set, 0, 2 * this.parts, this.resolve, 0); e.copyBufferToBuffer(this.resolve, 0, this.back, 0, 16 * this.parts); if (copy) e.copyBufferToBuffer(this.out, 0, this.copy, 0, COUNT * 4); d.queue.submit([e.finish()]); await this.back.mapAsync(1); const q = new BigUint64Array(this.back.getMappedRange()); let ms = 0; for (let i = 0; i < q.length; i += 2) ms += Number(q[i + 1] - q[i]) / 1e6; this.back.unmap(); return ms / times; };
    this.first ??= { go, pass };
    return { name, ...info, compileMs: performance.now() - t, bytes: buffers.reduce((s, b) => s + b.size, 0), run: (k, times) => go(k, false, times), read: async k => { await go(k, true); await this.copy.mapAsync(1); const r = new Float32Array(this.copy.getMappedRange().slice(0)); this.copy.unmap(); return r; }, dispose() { for (const b of buffers) b.destroy(); } };
  }
}

const ours = mask => `fn benchClosest(a: vec4f, b: vec4f) -> f32 { let h = bvhClosest(BvhRay(a.xyz, a.w, b.xyz, b.w)${mask}); return select(h.t, -1.0, h.triangle == BVH_MISS); }\nfn benchAny(a: vec4f, b: vec4f) -> bool { return bvhAny(BvhRay(a.xyz, a.w, b.xyz, b.w)${mask}); }`;
/** Meshes and, if there are any, instances of them on the card. */
export async function upload(device, { meshes, instances }, options) {
  const built = []; for (const positions of meshes) built.push(await buildMesh({ positions }, options)); const scene = new BvhScene(device, { meshes: built, maxInstances: instances?.length }); if (instances) scene.setInstances(instances); return { scene, built };
}
export async function widebvh(direct, input, variants = { widebvh: {}, 'widebvh, watertight: false': { watertight: false } }, tree) {
  await buildMesh({ positions: input.meshes[0].slice(0, 9000) }); let t = performance.now(); const { scene, built } = await upload(direct.d, input, tree), buildMs = performance.now() - t, out = []; t = performance.now(); (await upload(direct.d, input, { ...tree, workers: 0 })).scene.destroy(); const oneThreadMs = performance.now() - t;
  for (const [name, o] of Object.entries(variants)) out.push(await direct.engine(name, (o.make ?? traversalWGSL)({ ...o, stack: scene.stack, instances: !!input.instances }) + ours(input.instances ? ', 0xffffffffu' : ''), [scene.nodes, scene.triangles], { buildMs, oneThreadMs, nodeBytes: scene.nodes.size })); return out;
}

/** The options of `buildMesh` against each other. */
export async function widebvhTrees(direct, input) {
  const out = []; for (const [name, tree] of Object.entries({ widebvh: {}, 'widebvh, optimize': { optimize: true }, 'widebvh, split: 0.3': { split: .3 }, 'widebvh, split: 1': { split: 1 }, 'widebvh, optimize and split: 0.3': { optimize: true, split: .3 } })) out.push(...await widebvh(direct, input, { [name]: {} }, tree)); return out;
}

export async function pmndrs(direct, { meshes, instances }, formats) {
  const lib = './node_modules/@pmndrs/bvh/dist/', { createTinyBvhBuilder, traceModuleWgsl, buildTraceScene } = await import(lib + 'index.js'), { buildMeshBvhWithTinyBvh } = await import(lib + 'trace/mesh-bvh-topology.js');
  const tiny = await createTinyBvhBuilder({ releaseAboveBytes: Infinity }), build = g => buildMeshBvhWithTinyBvh(g, tiny, {}), out = [], one = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
  // One static instance: the library then folds the geometry into its upper level, the fastest arrangement it offers
  const make = (meshes, nodeFormat) => buildTraceScene(meshes.map(positions => ({ positions, indices: null })), instances ? instances.map((x, i) => ({ meshIndex: x.mesh, instanceIndex: i, objectToWorld: Float32Array.from(x.matrix) })) : [{ meshIndex: 0, instanceIndex: 0, objectToWorld: one, static: true }], { nodeFormat, build }); await make(meshes.map(m => m.slice(0, 9000)), 'quantized');
  for (const [name, o] of Object.entries(formats)) {
    const t = performance.now(), s = await make(meshes, o.nodeFormat), buildMs = performance.now() - t, up = a => { const b = direct.d.createBuffer({ size: Math.max(16, a.byteLength), usage: 0x88 }); direct.d.queue.writeBuffer(b, 0, a); return b; };
    const code = traceModuleWgsl({ traceSlot: { group: 0, firstBinding: 0 }, stackSize: s.requiredStackSize, ...o }) + '\nfn benchClosest(a: vec4f, b: vec4f) -> f32 { return bvhTraceClosest(BvhRay(a.xyz, a.w, b.xyz, b.w)).t; }\nfn benchAny(a: vec4f, b: vec4f) -> bool { return bvhTraceAny(BvhRay(a.xyz, a.w, b.xyz, b.w)); }';
    out.push(await direct.engine(name, code, [up(s.nodes), up(s.triangles), up(s.topLevel.buffer)], { buildMs, nodeBytes: s.nodes.byteLength }));
  }
  return out;
}

/** Median time on the card of the pass that `record` writes. Before each the card traces rays for 40 ms, or it would build half asleep. */
async function timed(direct, rounds, record) {
  const device = direct.d, { go, pass } = direct.first, times = direct.parts * await often(n => go(1, false, n)), set = device.createQuerySet({ type: 'timestamp', count: 2 }), resolve = device.createBuffer({ size: 16, usage: 0x204 }), back = device.createBuffer({ size: 16, usage: 9 }), ms = [], start = performance.now();
  while (ms.length < rounds) { const e = device.createCommandEncoder(), p = e.beginComputePass(); pass(p, 1, 0, times); p.end(); const after = record(e, { querySet: set, beginningOfPassWriteIndex: 0, endOfPassWriteIndex: 1 }); e.resolveQuerySet(set, 0, 2, resolve, 0); e.copyBufferToBuffer(resolve, 0, back, 0, 16); device.queue.submit([e.finish()]); await back.mapAsync(1); const q = new BigUint64Array(back.getMappedRange()); if (performance.now() - start > 500) ms.push(Number(q[1] - q[0]) / 1e6); back.unmap(); await after?.(); }
  return ms.sort((a, b) => a - b)[ms.length >> 1];
}

/** Trees built on the graphics card, again and again as for a mesh that changes every frame. */
export async function widebvhOnCard(direct, { meshes: [positions] }, rounds) {
  const d = direct.d, count = positions.length / 9, scene = new BvhScene(d, { meshes: [{ maxTriangles: count }] }), builder = await BvhBuilder.create(d, { maxTriangles: count }), corners = d.createBuffer({ size: positions.byteLength, usage: 0x88 }); d.queue.writeBuffer(corners, 0, positions);
  const job = builder.prepare(scene, 0, { positions: corners }), buildMs = await timed(direct, rounds, (e, timestampWrites) => { const p = e.beginComputePass({ timestampWrites }); job.encode(p); p.end(); }); await d.queue.onSubmittedWorkDone(); job.destroy(); builder.destroy(); corners.destroy();
  return [await direct.engine('widebvh, built on the card', scene.wgsl() + ours(''), [scene.nodes, scene.triangles], { buildMs, nodeBytes: scene.nodes.size })];
}
export async function pmndrsOnCard(direct, { meshes: [positions] }, rounds) {
  const lib = './node_modules/@pmndrs/bvh/dist/', { traceModuleWgsl, buildTraceScene, GpuHplocBuilder, GpuLbvhBuilder } = await import(lib + 'index.js'), { GpuWideCollapse } = await import(lib + 'gpu-wide-collapse.js'), one = Float32Array.of(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1), geometry = { positions, indices: null }, out = [], d = direct.d, up = a => { const b = d.createBuffer({ size: Math.max(16, a.byteLength), usage: 0x88 }); d.queue.writeBuffer(b, 0, a); return b; }, wide = await GpuWideCollapse.create(d, { format: 'cwbvh8' });
  for (const [method, Builder] of [['H-PLOC', GpuHplocBuilder], ['LBVH', GpuLbvhBuilder]]) {
    // Eight-wide nodes hold three triangles per leaf at most, so they come from a tree of their own
    const builder = new Builder(d); await builder.prepare(); for (const [name, o, options] of [['quantized', { nodeFormat: 'quantized' }, {}], ['f32', { nodeFormat: 'f32' }, {}], ['cwbvh8 folded', { nodeFormat: 'cwbvh8', wideDecode: 'folded' }, { maxLeafPrimitives: 3 }]]) {
      const batch = builder.createBatch([geometry], { parents: false, ...options }); let buildMs = await timed(direct, rounds, (e, writes) => { batch.encode(e, writes); }); const trees = await batch.finish(), [layout] = await builder.readLayouts(trees), mesh = trees.meshes[0]; if (!layout) { out.push({ name: `@pmndrs/bvh, ${method}, ${name}`, error: `refused: ${mesh.problem}` }); continue; }
      // Folding is a step of its own there and has no place for timestamps, so its encoder adds them on the way
      if (options.maxLeafPrimitives) buildMs += await timed(direct, rounds, (e, timestampWrites) => { const run = wide.encode({ clearBuffer: (...a) => e.clearBuffer(...a), copyBufferToBuffer: (...a) => e.copyBufferToBuffer(...a), beginComputePass: o => e.beginComputePass({ ...o, timestampWrites }) }, trees.nodes, trees.triangles, [{ srcNode: mesh.nodeOffset, nodeCount: mesh.nodeCount, srcTriangle: mesh.triangleOffset, triangleCount: mesh.triangleCount, maxDepth: mesh.maxDepth }]); return async () => { await run.counts(); run.destroy(); }; });
      const s = await buildTraceScene([geometry], [{ meshIndex: 0, instanceIndex: 0, objectToWorld: one, static: true }], { nodeFormat: o.nodeFormat, build: () => layout }), code = traceModuleWgsl({ traceSlot: { group: 0, firstBinding: 0 }, stackSize: s.requiredStackSize, ...o }) + '\nfn benchClosest(a: vec4f, b: vec4f) -> f32 { return bvhTraceClosest(BvhRay(a.xyz, a.w, b.xyz, b.w)).t; }\nfn benchAny(a: vec4f, b: vec4f) -> bool { return bvhTraceAny(BvhRay(a.xyz, a.w, b.xyz, b.w)); }';
      out.push(await direct.engine(`@pmndrs/bvh, ${method}, ${name}`, code, [up(s.nodes), up(s.triangles), up(s.topLevel.buffer)], { buildMs, nodeBytes: s.nodes.byteLength })); trees.destroy();
    }
  }
  return out;
}

export async function threeMeshBvh({ meshes, instances }, rays, kinds, powerPreference) {
  const THREE = await import('three/webgpu'), { Fn, If, instanceIndex, storage, wgslFn } = await import('three/tsl'), { MeshBVH, SAH } = await import('three-mesh-bvh'), { BVHComputeData } = await import('three-mesh-bvh/webgpu');
  const adapter = await navigator.gpu.requestAdapter({ powerPreference }), L = adapter.limits, renderer = new THREE.WebGPURenderer({ trackTimestamp: true, powerPreference, requiredLimits: { maxStorageBufferBindingSize: L.maxStorageBufferBindingSize, maxBufferSize: L.maxBufferSize, maxStorageBuffersPerShaderStage: L.maxStorageBuffersPerShaderStage } }); await renderer.init();
  const t = performance.now(), material = new THREE.MeshBasicMaterial(), geometries = meshes.map(P => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setIndex(new THREE.BufferAttribute(Uint32Array.from({ length: P.length / 3 }, (_, i) => i), 1)); g.boundsTree = new MeshBVH(g, { strategy: SAH, verbose: false }); return g; });
  const objects = geometries.map((g, k) => { if (!instances) return new THREE.Mesh(g, material); const own = instances.filter(x => x.mesh === k), m = new THREE.InstancedMesh(g, material, own.length); own.forEach((x, i) => m.setMatrixAt(i, new THREE.Matrix4().fromArray(x.matrix))); return m; }); for (const o of objects) o.updateMatrixWorld(true);
  const data = new BVHComputeData(objects, { attributes: { position: 'vec4f' }, autogenerateBvh: false }); await data.update(); const buildMs = performance.now() - t, size = n => n.proxyNode.value.array.byteLength, S = data.storage, bytes = size(S.nodes) + size(S.objects) + size(S.geometry);
  const first = wgslFn('fn traceClosest(origin: vec3f, direction: vec3f, maxDist: f32) -> vec4f { var ray: Ray; ray.origin = origin; ray.direction = direction; ray.maxDist = maxDist; var hit: IntersectionResult; bvh_RaycastFirstHit(ray, &hit); return vec4f(select(-1.0, hit.dist, hit.didHit), 0.0, 0.0, 0.0); }', [data.fns.raycastFirstHit]), any = wgslFn('fn traceAny(origin: vec3f, direction: vec3f, maxDist: f32) -> vec4f { var ray: Ray; ray.origin = origin; ray.direction = direction; ray.maxDist = maxDist; return vec4f(select(0.0, 1.0, bvh_RaycastAnyHit(ray)), 0.0, 0.0, 0.0); }', [data.fns.raycastAnyHit]);
  const K = kinds.map(k => { const input = new THREE.StorageBufferAttribute(rays.slice(k.base * 8, (k.base + COUNT) * 8), 4), result = new THREE.StorageBufferAttribute(COUNT, 4), R = storage(input, 'vec4', COUNT * 2).toReadOnly(), O = storage(result, 'vec4', COUNT); return { result, node: Fn(() => { If(instanceIndex.lessThan(COUNT), () => { const a = R.element(instanceIndex.mul(2)), b = R.element(instanceIndex.mul(2).add(1)); O.element(instanceIndex).assign((k.any ? any : first)({ origin: a.xyz, direction: b.xyz, maxDist: b.w })); }); })().compute(COUNT, [64]), rows: {} }; });
  for (const k of K) { await renderer.computeAsync(k.node); await renderer.resolveTimestampsAsync('compute'); }
  return [{ name: 'three-mesh-bvh/webgpu', buildMs, bytes, nodeBytes: size(S.nodes), run: async (k, times = 1) => { renderer.compute(K[k].rows[times] ??= new Array(times).fill(K[k].node)); return await renderer.resolveTimestampsAsync('compute') / times; }, read: async k => { renderer.compute(K[k].node); await renderer.resolveTimestampsAsync('compute'); const v = new Float32Array(await renderer.getArrayBufferAsync(K[k].result)), r = new Float32Array(COUNT); for (let i = 0; i < COUNT; i++) r[i] = v[i * 4]; return r; }, dispose() { renderer.dispose(); } }];
}
