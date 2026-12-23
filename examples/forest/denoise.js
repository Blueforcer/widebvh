/**
 * From a few rays per pixel to a calm picture, in three steps. shader.js says what `sharp` and `soft` are.
 *
 * 1. `blur`     The soft light carries nearly all of the grain. Four rounds with growing gaps average it over a wide area,
 *               held back where the distance jumps.
 * 2. `compose`  Puts it behind the sharp parts: every needle keeps its own colour, sun and depth in the mist.
 * 3. `join`     Adds the frame to the picture so far, moved to where things are now. Each frame looks at other spots between
 *               the pixels, so edges get smooth, and the picture gets finer than the grid if that is coarser than the pixels.
 */
const head = /* wgsl */`
struct View { eye: vec3f, frame: u32, x: vec3f, grid: f32, y: vec3f, coarse: f32, z: vec3f, lens: f32, sun: vec3f, focus: f32, size: vec2f, fine: vec2f, wide: vec2f, mist: f32 }`;

const blur = /* wgsl */`
@group(0) @binding(0) var mistIn: texture_2d<f32>;
@group(0) @binding(1) var bounceIn: texture_2d<f32>;
@group(0) @binding(2) var mistOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(3) var bounceOut: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var<uniform> gap: vec4i;
const K = array<f32, 3>(0.375, 0.25, 0.0625);
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let size = vec2i(textureDimensions(mistIn)); let p = vec2i(id.xy); if (any(p >= size)) { return; }
  let m0 = textureLoad(mistIn, p, 0); let b0 = textureLoad(bounceIn, p, 0); let near = log2(m0.w); var m = vec4f(0.0); var b = vec4f(0.0);
  for (var y = -2; y <= 2; y++) { for (var x = -2; x <= 2; x++) {
    let q = p + vec2i(x, y) * gap.x; if (any(q < vec2i(0)) || any(q >= size)) { continue; }
    let mq = textureLoad(mistIn, q, 0); let bq = textureLoad(bounceIn, q, 0); let w = K[abs(x)] * K[abs(y)]; let far = abs(log2(mq.w) - near);
    m += vec4f(mq.xyz, 1.0) * w * exp(-4.0 * far); b += vec4f(bq.xyz, 1.0) * w * bq.w * exp(-5.0 * far);
  } }
  textureStore(mistOut, p, vec4f(m.xyz / m.w, m0.w)); textureStore(bounceOut, p, vec4f(b.xyz / max(b.w, 1e-6), b0.w));
}`;

const compose = head + /* wgsl */`
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var mistIn: texture_2d<f32>;
@group(0) @binding(2) var bounceIn: texture_2d<f32>;
@group(0) @binding(3) var sharpIn: texture_2d<f32>;
@group(0) @binding(4) var colorIn: texture_2d<f32>;
@group(0) @binding(5) var frameOut: texture_storage_2d<rgba16float, write>;
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let p = id.xy; if (any(p >= textureDimensions(sharpIn))) { return; } let c = textureLoad(colorIn, p, 0); let s = textureLoad(sharpIn, p, 0); let near = log2(s.w); let last = vec2i(textureDimensions(mistIn)) - 1;
  // From the four soft samples around, those at a similar distance
  let at = (vec2f(p) * view.grid + view.fine - view.wide) / view.coarse; let f = fract(at); var m = vec4f(0.0); var b = vec4f(0.0);
  for (var i = 0; i < 4; i++) { let o = vec2i(i & 1, i >> 1); let q = clamp(vec2i(floor(at)) + o, vec2i(0), last); let g = mix(1.0 - f, f, vec2f(o)); let w = g.x * g.y + 1e-4; let mq = textureLoad(mistIn, q, 0); let bq = textureLoad(bounceIn, q, 0); let far = abs(log2(mq.w) - near); m += vec4f(mq.xyz, 1.0) * w * (exp(-4.0 * far) + 1e-4); b += vec4f(bq.xyz, 1.0) * w * bq.w * (exp(-5.0 * far) + 1e-4); }
  textureStore(frameOut, p, vec4f(s.xyz + b.xyz / max(b.w, 1e-12) * c.xyz + m.xyz / m.w * c.w, s.w));
}`;

const join = head + /* wgsl */`
struct Before { eye: vec3f, still: f32, x: vec3f, grid: f32, y: vec3f, valid: f32, z: vec3f, most: f32 }
@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<uniform> before: Before;
@group(0) @binding(2) var frame: texture_2d<f32>;
@group(0) @binding(3) var frameBefore: texture_2d<f32>;
@group(0) @binding(4) var past: texture_2d<f32>;
@group(0) @binding(5) var next: texture_storage_2d<rgba16float, write>;
@group(0) @binding(6) var linear: sampler;
/** Sharper than a plain bilinear lookup, which would blur the picture a little more with every step of the camera. */
fn moved(at: vec2f) -> vec4f {
  let c = floor(at - 0.5) + 0.5; let f = at - c; let w0 = f * (-0.5 + f * (1.0 - 0.5 * f)); let w1 = 1.0 + f * f * (-2.5 + 1.5 * f); let w2 = f * (0.5 + f * (2.0 - 1.5 * f)); let w3 = f * f * (-0.5 + 0.5 * f); let w12 = w1 + w2; let a = (c - 1.0) / view.size; let b = (c + w2 / w12) / view.size; let d = (c + 2.0) / view.size;
  var s = textureSampleLevel(past, linear, b, 0.0) * w12.x * w12.y; var w = w12.x * w12.y; s += textureSampleLevel(past, linear, vec2f(a.x, b.y), 0.0) * w0.x * w12.y; s += textureSampleLevel(past, linear, vec2f(d.x, b.y), 0.0) * w3.x * w12.y; s += textureSampleLevel(past, linear, vec2f(b.x, a.y), 0.0) * w12.x * w0.y; s += textureSampleLevel(past, linear, vec2f(b.x, d.y), 0.0) * w12.x * w3.y; w += (w0.x + w3.x) * w12.y + (w0.y + w3.y) * w12.x; return max(s / w, vec4f(0.0));
}
/** Where a point, seen from the camera before, was in the picture before. */
fn spot(v: vec3f) -> vec2f { return vec2f(dot(v, before.x) / dot(before.x, before.x), -dot(v, before.y) / dot(before.y, before.y)) / max(dot(v, before.z), 0.01) * view.size.y + 0.5 * view.size; }
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2f(id.xy) + 0.5; if (any(q > view.size)) { return; } let k = view.grid; let last = vec2i(textureDimensions(frame)) - 1; let g = vec2i(floor((q - view.fine) / k + 0.5));
  // The nine samples around this pixel, how far they spread and the nearest thing among them
  var near: array<vec4f, 9>; var mean = vec3f(0.0); var square = vec3f(0.0); var t = 1e9;
  for (var i = 0; i < 9; i++) { let j = clamp(g + vec2i(i % 3, i / 3) - 1, vec2i(0), last); let c = textureLoad(frame, j, 0); let e = vec2f(j) * k + view.fine - q; near[i] = vec4f(c.xyz, dot(e, e)); mean += c.xyz; square += c.xyz * c.xyz; t = min(t, c.w); }
  var old = vec4f(0.0); var slip = 0.0;
  if (before.valid > 0.0) { if (before.still > 0.0) { old = textureLoad(past, id.xy, 0); } else {
    let uv = (q - 0.5 * view.size) / view.size.y; let way = normalize(view.z + view.x * uv.x - view.y * uv.y) * t; let v = view.eye + way - before.eye; let at = spot(v);
    if (dot(v, before.z) > 0.01 && all(at >= vec2f(0.0)) && all(at <= view.size)) {
      // Was the same thing visible there before? Any of the neighbours will do, leaves are thinner than the grid
      let b = vec2i(at / before.grid); let end = vec2i(textureDimensions(frameBefore)) - 1; let far = length(v); var off = 1e9; for (var y = -1; y <= 1; y++) { for (var x = -1; x <= 1; x++) { off = min(off, abs(textureLoad(frameBefore, clamp(b + vec2i(x, y), vec2i(0), end), 0).w - far)); } }
      if (off < 0.1 * far || t >= 1499.0) { old = moved(at); mean /= 9.0; let spread = sqrt(max(square / 9.0 - mean * mean, vec3f(0.0))) * 2.0 + 0.02; old = vec4f(clamp(old.xyz, mean - spread, mean + spread), old.w); slip = distance(at, spot(way)); }
    }
  } }
  // old.w counts the samples a pixel has seen. Near and far things slide past each other when the camera walks, and one pixel holds both:
  // the faster, the less the past is worth
  let seen = min(old.w, before.most / (1.0 + 3.0 * slip));
  // The reach of a pixel is as wide as it takes to hold about three samples: soft at first, then sharper than the grid. If it were narrow from
  // the start, neighbours would show the grain of different frames, a pattern as wide as the grid
  let tight = clamp(seen * 1.05, 1.4 / (k * k), 2.0); var sum = vec4f(0.0); for (var i = 0; i < 9; i++) { sum += vec4f(near[i].xyz, 1.0) * exp(-tight * near[i].w); }
  let w = sum.w * tight * 0.3183; textureStore(next, id.xy, vec4f(mix(old.xyz, sum.xyz / max(sum.w, 1e-9), w / (seen + w)), seen + w));
}`;

const screen = /* wgsl */`
struct Screen { width: u32, exact: f32 }
@group(0) @binding(0) var picture: texture_2d<f32>;
@group(0) @binding(1) var<storage, read> image: array<vec4f>;
@group(0) @binding(2) var<uniform> size: Screen;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(vec2f(f32(i & 1u), f32(i >> 1u)) * 4.0 - 1.0, 0.0, 1.0); }
@fragment fn color(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let sum = image[u32(p.y) * size.width + u32(p.x)]; var c = mix(textureLoad(picture, vec2u(p.xy), 0).xyz, sum.xyz / max(sum.w, 1.0), size.exact * step(1.0, sum.w)) * 0.95;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14); return vec4f(pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), 1.0);
}`;

export async function createDenoiser(device, format, view) {
  const compute = code => device.createComputePipelineAsync({ layout: 'auto', compute: { module: device.createShaderModule({ code }) } }), show = device.createShaderModule({ code: screen });
  const [blurs, composes, joins, shows] = await Promise.all([blur, compose, join].map(compute).concat(device.createRenderPipelineAsync({ layout: 'auto', vertex: { module: show }, fragment: { module: show, targets: [{ format }] } })));
  const uniform = size => device.createBuffer({ size, usage: 0x48 }), gaps = [1, 2, 4, 8].map(g => { const b = uniform(16); device.queue.writeBuffer(b, 0, new Int32Array([g, 0, 0, 0])); return b; }), before = uniform(64), size = uniform(16), linear = device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
  const texture = (w, h) => device.createTexture({ size: [w, h], format: 'rgba16float', usage: 4 | 8 }), group = (p, list) => device.createBindGroup({ layout: p.getBindGroupLayout(0), entries: list.map((r, binding) => ({ binding, resource: r instanceof GPUTexture ? r.createView() : r instanceof GPUBuffer ? { buffer: r } : r })) });
  let parts = [], frames = [], pictures = [], blurring, composing, joining, showing, W = 0, H = 0, fine = 0, wide = 0, turn = 0, last = null, old = null, spent = null; const cells = g => [Math.ceil(W / g), Math.ceil(H / g)];
  return {
    /** Size of the picture, and the buffer with the exact one. */
    resize(width, height, image) { W = width; H = height; pictures.forEach(t => t.destroy()); pictures = [texture(W, H), texture(W, H)]; showing = pictures.map(p => group(shows, [p, image, size])); fine = 0; last = null; },
    /** Pixels from one sharp and from one soft sample to the next. Returns the four textures the path tracer writes to. */
    grid(a, b) {
      if (a !== fine || b !== wide) {
        [...parts, frames[1 - turn], old, spent].forEach(t => t?.destroy()); spent = null; old = frames[turn]; fine = a; wide = b; parts = [a, a, b, b, b, b].map(g => texture(...cells(g))); frames = [texture(...cells(a)), texture(...cells(a))]; const [sharp, color, m, l, m2, l2] = parts;
        blurring = gaps.map((g, i) => group(blurs, i & 1 ? [m2, l2, m, l, g] : [m, l, m2, l2, g])); composing = frames.map(f => group(composes, [view, m, l, sharp, color, f])); joining = [0, 1].map(i => group(joins, [view, before, frames[i], old && i !== turn ? old : frames[1 - i], pictures[1 - i], pictures[i], linear]));
      }
      return parts.slice(0, 4);
    },
    /** Next picture. `camera`: 12 numbers, where from and the three axes. */
    run(encoder, camera, still) {
      const d = new Float32Array(16), c = last?.camera ?? camera; for (let i = 0; i < 4; i++) d.set(c.slice(i * 3, i * 3 + 3), i * 4); d[3] = still ? 1 : 0; d[7] = last?.fine ?? fine; d[11] = last ? 1 : 0; d[15] = still ? 64 : 30 / fine ** 2; device.queue.writeBuffer(before, 0, d); turn ^= 1; last = { camera, fine };
      const p = encoder.beginComputePass(), run = (pipe, g, [x, y]) => { p.setPipeline(pipe); p.setBindGroup(0, g); p.dispatchWorkgroups(Math.ceil(x / 8), Math.ceil(y / 8)); }; blurring.forEach(g => run(blurs, g, cells(wide))); run(composes, composing[turn], cells(fine)); run(joins, joining[turn], [W, H]); p.end();
      // From now on the frame before lies on the new grid too
      if (old) { spent = old; old = null; joining[turn] = group(joins, [view, before, frames[turn], frames[1 - turn], pictures[1 - turn], pictures[turn], linear]); }
    },
    /** `exact`: share of the exact picture. */
    show(encoder, target, exact) { const s = new ArrayBuffer(16); new Uint32Array(s)[0] = W; new Float32Array(s)[1] = exact; device.queue.writeBuffer(size, 0, s); const q = encoder.beginRenderPass({ colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store' }] }); q.setPipeline(shows); q.setBindGroup(0, showing[turn]); q.draw(3); q.end(); }
  };
}
