import { buildMesh, BvhScene, requiredLimits } from '../../src/index.js';
import { createDenoiser } from './denoise.js';
import { tracer } from './shader.js';
import { grow } from './world.js';

const $ = id => document.getElementById(id), query = new URLSearchParams(location.search), goal = +(query.get('samples') ?? 0), fail = t => { $('state').textContent = t; throw new Error(t); };
const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' }); if (!adapter) fail('This browser has no WebGPU'); const device = await adapter.requestDevice({ requiredLimits: requiredLimits(adapter) }); device.lost.then(i => { if (i.reason !== 'destroyed') fail(`The graphics device was lost: ${i.message}`); });

const { N, STEP, ROCK, heights, floor, kinds, geometries, list } = await grow(async (i, n) => { $('state').textContent = `Growing ${i} of ${n}`; await new Promise(r => setTimeout(r)); });
const meshes = [], begin = performance.now(); for (const g of geometries) meshes.push(await buildMesh(g)); const built = performance.now() - begin;

let t = performance.now(); const scene = new BvhScene(device, { meshes, maxInstances: list.length }); scene.setInstances(list); const placed = performance.now() - t, triangles = list.reduce((s, i) => s + meshes[i.mesh].triangleCount, 0), memory = (scene.nodes.size + scene.triangles.size) / 1e6;
const big = triangles >= 1e9 ? (triangles / 1e9).toFixed(2) + ' billion' : (triangles / 1e6).toFixed(0) + ' million'; $('triangles').textContent = big; $('instances').textContent = list.length.toLocaleString('en'); $('memory').textContent = memory.toFixed(0) + ' MB'; $('build').textContent = (built + placed).toFixed(0) + ' ms';

/* Shader and buffers */
const buffer = (size, usage) => device.createBuffer({ size, usage }), looks = new Float32Array(kinds.length * 8); kinds.forEach((k, i) => { looks.set([...k.wood, i ? k.first : 0, ...k.green, k.pass], i * 8); }); const B = { view: buffer(112, 0x48), looks: buffer(looks.byteLength, 0x88), ground: buffer(heights.byteLength, 0x88), rays: buffer(16, 0x8c), read: buffer(16, 9), size: buffer(16, 0x48) }; device.queue.writeBuffer(B.looks, 0, looks); device.queue.writeBuffer(B.ground, 0, heights);
const module = device.createShaderModule({ code: tracer(scene.wgsl(), { n: N, step: STEP, rock: ROCK }) }), l0 = device.createBindGroupLayout({ entries: scene.layoutEntries() }), l1 = device.createBindGroupLayout({ entries: ['uniform', 'storage', 'read-only-storage', 'read-only-storage', 'storage', 0, 0, 0, 0].map((type, binding) => ({ binding, visibility: 4, ...(type ? { buffer: { type } } : { storageTexture: { format: 'rgba16float' } }) })) }); $('state').textContent = 'Compiling';
const canvas = $('screen'), context = canvas.getContext('webgpu'), format = navigator.gpu.getPreferredCanvasFormat(); context.configure({ device, format, alphaMode: 'opaque' }); const layout = device.createPipelineLayout({ bindGroupLayouts: [l0, l1] }), [sharp, soft, exact, denoiser] = await Promise.all([...['sharp', 'soft', 'exact'].map(entryPoint => device.createComputePipelineAsync({ layout, compute: { module, entryPoint } })), createDenoiser(device, format, B.view)]).catch(e => fail(e.message)), g0 = device.createBindGroup({ layout: l0, entries: scene.bindEntries() });
// Every ray goes through a grid laid over the pixels, as fine as the card manages at a steady pace. That is found out while it runs
class Grid {
  constructor(size, fixed) { this.size = fixed ?? size; this.fixed = fixed; this.pace = this.n = 0; }
  took(ms) { this.pace = this.n++ ? this.pace + (ms - this.pace) * .2 : ms; const { size, pace } = this; if (this.fixed || this.n < 8) return; const next = pace > 32 ? Math.min(10, Math.max(size + 1, Math.round(size * Math.sqrt(pace / 25)))) : size > 1 && pace * (size / (size - 1)) ** 2 < 25 ? size - 1 : size; if (next !== size) this.n = 0; this.size = next; }
  /** Frame `n` looks at another pixel under each cell of the grid, in an order that jumps far, and at another spot inside it. */
  spot(n, size = this.size) { const cell = n * [1, 1, 3, 5, 7, 11, 23, 30, 39, 50, 61][size] % size ** 2; return [cell % size + (n * .754877666 + .5) % 1, Math.floor(cell / size) + (n * .569840291 + .5) % 1]; }
}
const live = new Grid(4, +query.get('grid') || undefined), whole = new Grid(6), COARSE = 4, CALM = 96;
let width = 0, height = 0, image, g1, used = 0; function resize() { width = canvas.width = Math.max(64, Math.round(innerWidth * Math.min(devicePixelRatio, 2))); height = canvas.height = Math.max(64, Math.round(innerHeight * Math.min(devicePixelRatio, 2))); image?.destroy(); image = buffer(width * height * 16, 0x88); denoiser.resize(width, height, image); used = still = 0; }
function bind() { if (used === live.size) return; used = live.size; g1 = device.createBindGroup({ layout: l1, entries: [...[B.view, image, B.looks, B.ground, B.rays].map(buffer => ({ buffer })), ...denoiser.grid(used, used * COARSE).map(t => t.createView())].map((resource, binding) => ({ binding, resource })) }); }

/* Camera: drag to look, WASD to walk */
let still = 0, paths = 0, yaw = +(query.get('yaw') ?? .25), pitch = +(query.get('pitch') ?? .12); const eye = [1, 1.6, 30]; if (query.has('eye')) query.get('eye').split(',').forEach((v, i) => eye[i] = +v); let above = eye[1]; const keys = new Set(); addEventListener('resize', resize); addEventListener('keydown', e => { if (e.code === 'KeyH') document.body.classList.toggle('bare'); keys.add(e.code); }); addEventListener('keyup', e => keys.delete(e.code)); addEventListener('blur', () => keys.clear()); canvas.onpointerdown = e => canvas.setPointerCapture(e.pointerId); canvas.onpointermove = e => { if (!canvas.hasPointerCapture(e.pointerId)) return; yaw -= e.movementX * .003; pitch = Math.max(-1.4, Math.min(1.4, pitch + e.movementY * .003)); still = 0; };
function walk(dt) { const f = keys.has('KeyW') - keys.has('KeyS'), s = keys.has('KeyD') - keys.has('KeyA'), u = keys.has('KeyE') - keys.has('KeyQ'); if (!f && !s && !u) return; const v = (keys.has('ShiftLeft') ? 24 : 5) * dt; eye[0] += (-Math.sin(yaw) * f + Math.cos(yaw) * s) * v; eye[2] += (-Math.cos(yaw) * f - Math.sin(yaw) * s) * v; above = Math.max(.3, above + u * v); still = 0; }

resize(); let last = performance.now(), tick = 0, busy = 0, traced = 0, since = last; const angle = +(query.get('sun') ?? .42), side = +(query.get('side') ?? .1), sun = [Math.sin(side) * Math.cos(angle), Math.sin(angle), -Math.cos(side) * Math.cos(angle)], open = +(query.get('fov') ?? 1.05), data = new ArrayBuffer(112), f32 = new Float32Array(data), u32 = new Uint32Array(data); document.body.classList.add('ready'); if (query.has('bare')) document.body.classList.add('bare');
async function frame() {
  const now = performance.now(); walk(Math.min(.1, (now - last) / 1000)); last = now; eye[1] = floor(eye[0], eye[2]) + above; const cp = Math.cos(pitch), z = [-Math.sin(yaw) * cp, Math.sin(pitch), -Math.cos(yaw) * cp], x = [Math.cos(yaw) * open, 0, -Math.sin(yaw) * open], y = [Math.sin(yaw) * Math.sin(pitch) * open, cp * open, Math.cos(yaw) * Math.sin(pitch) * open];
  if (!goal || paths < goal) {
    // First a calm picture from few rays. Once nothing has moved for a while, whole paths add up to the exact one and take over when they are just as calm
    const settled = goal || still >= CALM, grid = settled ? whole : live, e = device.createCommandEncoder(); if (still === (goal ? 0 : CALM)) { e.clearBuffer(image); paths = 0; } bind(); const n = grid.size; e.clearBuffer(B.rays);
    f32.set(eye, 0); u32[3] = tick; f32.set(x, 4); f32[7] = n; f32.set(y, 8); f32[11] = n * COARSE; f32.set(z, 12); f32[15] = +(query.get('lens') ?? .012); f32.set(sun, 16); f32[19] = +(query.get('focus') ?? 9); f32.set([width, height, ...grid.spot(tick), (tick * .754877666 + .5) % 1 * n * COARSE, (tick * .569840291 + .5) % 1 * n * COARSE], 20); f32[26] = +(query.get('mist') ?? .008); device.queue.writeBuffer(B.view, 0, data);
    const p = e.beginComputePass(), run = (pipe, g) => { p.setPipeline(pipe); p.dispatchWorkgroups(Math.ceil(width / g / 8), Math.ceil(height / g / 8)); }; p.setBindGroup(0, g0); p.setBindGroup(1, g1); if (settled) { run(exact, n); paths += 1 / n ** 2; } else { run(sharp, n); run(soft, n * COARSE); paths = 0; } p.end(); e.copyBufferToBuffer(B.rays, 0, B.read, 0, 16);
    if (!settled) denoiser.run(e, [...eye, ...x, ...y, ...z], still > 0); denoiser.show(e, context.getCurrentTexture().createView(), goal ? 1 : Math.min(1, Math.max(0, Math.log2(paths / 48) / 3))); still++; tick++;
    const start = performance.now(); device.queue.submit([e.finish()]); await B.read.mapAsync(1); const ms = performance.now() - start; traced += new Uint32Array(B.read.getMappedRange())[0]; B.read.unmap(); busy += ms; grid.took(ms);
    if (now - since > 500) { $('speed').textContent = Math.round(traced / busy / 1000).toLocaleString('en') + ' M/s'; traced = busy = 0; since = now; } $('samples').textContent = paths < 10 ? paths.toFixed(1) : Math.floor(paths);
  } else if (!window.result) window.result = { samples: goal, triangles, instances: list.length, memory, built, placed, speed: $('speed').textContent };
  requestAnimationFrame(frame);
}
frame();
