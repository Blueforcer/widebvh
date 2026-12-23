/** Path tracer on top of the library: sun, sky, mist, up to `BOUNCES` diffuse bounces. One path per pixel and call. */
export const tracer = (bvh, size) => bvh + /* wgsl */`
struct View { eye: vec3f, frame: u32, x: vec3f, width: u32, y: vec3f, height: u32, z: vec3f, row: u32, sun: vec3f, lens: f32, focus: f32, mist: f32, pad: vec2f }
struct Look { wood: vec4f, green: vec4f }
@group(1) @binding(0) var<uniform> view: View;
@group(1) @binding(1) var<storage, read_write> image: array<vec4f>;
@group(1) @binding(2) var<storage, read> looks: array<Look>;
@group(1) @binding(3) var<storage, read> ground: array<f32>;
@group(1) @binding(4) var<storage, read_write> rays: atomic<u32>;
const BOUNCES = 4u;
const SUN = vec3f(17.0, 11.0, 6.2);
var<private> seed: vec4u;
fn random4() -> vec4f { seed = seed * 1664525u + 1013904223u; seed.x += seed.y * seed.w; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y; seed.w += seed.y * seed.z; seed ^= seed >> vec4u(16u); seed.x += seed.y * seed.w; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y; seed.w += seed.y * seed.z; return vec4f(seed >> vec4u(8u)) / 16777216.0; }

fn sky(d: vec3f) -> vec3f {
  let up = max(d.y, 0.0); let m = max(dot(d, view.sun), 0.0);
  let base = mix(vec3f(0.95, 0.82, 0.68), vec3f(0.20, 0.38, 0.72), 1.0 - pow(1.0 - up, 4.0)) * 0.95;
  return base + vec3f(1.0, 0.62, 0.30) * (0.55 * pow(m, 6.0) + 1.2 * pow(m, 60.0)) * (1.0 - 0.6 * up);
}
/** Mist lies in the valley: its density falls with the height. Returns the optical depth along the ray. */
fn mist(o: vec3f, d: vec3f, t: f32) -> f32 { let h = 26.0; let k = d.y / h; let a = view.mist * exp(-(o.y + 6.0) / h); return a * select((1.0 - exp(-k * t)) / k, t, abs(k * t) < 1e-3); }
fn sunRay(o: vec3f) -> BvhRay { let r = random4(); let a = r.x * 6.2831853; let q = sqrt(r.y) * 0.012; let x = normalize(cross(view.sun, vec3f(0.0, 1.0, 0.0))); return BvhRay(o, 0.002, normalize(view.sun + q * (x * cos(a) + cross(view.sun, x) * sin(a))), 2000.0); }
fn slope(p: vec2f) -> vec3f { let g = clamp(p / ${size.step.toFixed(6)} + ${(size.n / 2).toFixed(1)}, vec2f(1.0), vec2f(${(size.n - 2).toFixed(1)})); let i = vec2u(g); let f = fract(g); let W = ${size.n + 1}u;
  let c = i.y * W + i.x; let gx = mix(ground[c + 1u] - ground[c - 1u], ground[c + 2u] - ground[c], f.x); let gz = mix(ground[c + W] - ground[c - W], ground[c + 2u * W] - ground[c], f.y); return normalize(vec3f(-gx, ${(2 * size.step).toFixed(6)}, -gz)); }
fn noise(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f); let h = fract(sin(vec4f(dot(i, vec2f(127.1, 311.7)), dot(i + vec2f(1.0, 0.0), vec2f(127.1, 311.7)), dot(i + vec2f(0.0, 1.0), vec2f(127.1, 311.7)), dot(i + 1.0, vec2f(127.1, 311.7)))) * 43758.547); return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y); }

@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  let px = vec2u(id.x, id.y + view.row); if (px.x >= view.width || px.y >= view.height) { return; } seed = vec4u(px, view.frame, 77u); _ = random4();
  let r0 = random4(); let uv = (vec2f(px) + r0.xy - 0.5 * vec2f(f32(view.width), f32(view.height))) / f32(view.height); var d = normalize(view.z + view.x * uv.x - view.y * uv.y); let sharp = view.eye + d * view.focus / dot(d, view.z); let c = sqrt(r0.z) * view.lens; let o0 = view.eye + (view.x * cos(r0.w * 6.2831853) + view.y * sin(r0.w * 6.2831853)) * c / length(view.x);
  var o = o0; d = normalize(sharp - o); var light = vec3f(0.0); var weight = vec3f(1.0); var count = 0u;
  for (var bounce = 0u; bounce <= BOUNCES; bounce++) {
    let hit = bvhClosest(BvhRay(o, 0.001, d, 3000.0), 0xffffffffu); count++; let far = hit.triangle == BVH_MISS; let t = min(hit.t, 1500.0);
    if (bounce < 2u) {
      // Light scattered by the mist: one point on the way, lit by the sun if nothing stands between
      let depth = mist(o, d, t); let through = exp(-depth); let s = random4().x; let q = -log(1.0 - s * (1.0 - through)); var a = 0.0; var b = t; for (var i = 0; i < 12; i++) { let m = 0.5 * (a + b); if (mist(o, d, m) < q) { a = m; } else { b = m; } }
      let p = o + d * a; let m = dot(d, view.sun); let phase = mix(0.0796, 0.0796 * 0.51 / pow(1.49 - 1.4 * m, 1.5), 0.62); var glow = vec3f(0.30, 0.34, 0.38) * 0.7; count++; if (!bvhAny(sunRay(p), 0xffffffffu)) { glow += SUN * phase; } light += weight * (1.0 - through) * glow; weight *= through;
    }
    if (far) { light += weight * sky(d); break; }
    let mesh = hit.instance & 15u; let own = hit.instance >> 4u; let look = looks[mesh]; let leaf = hit.triangle >= u32(look.wood.w); let world = o + d * hit.t; var n: vec3f; var color: vec3f; var pass_ = 0.0;
    n = bvhNormal(hit);
    if (mesh == 0u) {
      n = slope(world.xz); let k = noise(world.xz * 0.35) * 0.6 + noise(world.xz * 2.3) * 0.4; let fine = noise(world.xz * 19.0) * 0.6 + noise(world.xz * 47.0) * 0.4; color = mix(vec3f(0.075, 0.052, 0.030), vec3f(0.060, 0.100, 0.022), smoothstep(0.35, 0.62, k)) * (0.45 + 1.1 * fine); let bump = vec2f(noise(world.xz * 31.0) - 0.5, noise(world.zx * 29.0) - 0.5) * 0.55; n = normalize(n + vec3f(bump.x, 0.0, bump.y)); if (n.y < 0.80) { color = mix(color, vec3f(0.20, 0.19, 0.175) * (0.5 + 0.8 * fine), smoothstep(0.80, 0.70, n.y)); }
    } else {
      let h = fract(sin(vec3f(f32(own % 9973u)) * vec3f(12.9898, 78.233, 37.719)) * 43758.547); let leafTone = fract(sin(f32(hit.triangle / 2u % 9973u) * 91.17) * 43758.547); color = select(look.wood.xyz * (0.6 + 0.8 * noise(vec2f(world.y * 9.0, dot(world.xz, vec2f(21.0, 17.0))))), look.green.xyz * (0.65 + 0.7 * leafTone) * mix(vec3f(0.80, 0.92, 0.75), vec3f(1.30, 1.06, 0.85), h.x), leaf); pass_ = select(0.0, look.green.w, leaf);
      if (mesh == ${size.rock}u) { let moss = smoothstep(0.25, 0.75, n.y * sign(dot(n, vec3f(0.0, 1.0, 0.0))) + 0.7 * (noise(world.xz * 5.0) - 0.5)); color = mix(color, vec3f(0.07, 0.11, 0.025), moss); }
    }
    if (dot(n, d) > 0.0) { n = -n; } let p = world + n * 0.002; let facing = dot(n, view.sun);
    let lit = select(max(facing, 0.0), max(facing, 0.0) * (1.0 - pass_) + max(-facing, 0.0) * pass_, leaf); if (lit > 0.0) { count++; if (!bvhAny(sunRay(select(world - n * 0.002, p, facing > 0.0)), 0xffffffffu)) { let tint = select(color, color * vec3f(1.55, 1.40, 0.55), facing < 0.0); light += weight * tint * SUN * lit * 0.3183 * exp(-mist(p, view.sun, 400.0)) * 3.1416 * 0.75; } }
    if (bounce == BOUNCES) { break; }
    let r = random4(); let z = r.x * 2.0 - 1.0; let a = r.y * 6.2831853; let s = vec3f(sqrt(max(0.0, 1.0 - z * z)) * vec2f(cos(a), sin(a)), z) * 0.999; if (r.z < pass_) { d = normalize(-n + s); o = world - n * 0.002; weight *= color * vec3f(1.55, 1.40, 0.55); } else { d = normalize(n + s); o = p; weight *= color; }
    let keep = clamp(max(weight.x, max(weight.y, weight.z)) * 2.0, 0.05, 1.0); if (bounce > 0u) { if (r.w > keep) { break; } weight /= keep; }
  }
  // One stray bright path must not leave a dot for hundreds of samples
  light = min(light, vec3f(12.0)); let i = px.y * view.width + px.x; let old = select(image[i], vec4f(0.0), view.frame == 0u); image[i] = old + vec4f(light, 1.0); atomicAdd(&rays, count);
}`;

export const screen = /* wgsl */`
struct Size { width: u32, height: u32, screen: vec2f }
@group(0) @binding(0) var<storage, read> image: array<vec4f>;
@group(0) @binding(1) var<uniform> size: Size;
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(vec2f(f32(i & 1u), f32(i >> 1u)) * 4.0 - 1.0, 0.0, 1.0); }
fn at(p: vec2i) -> vec3f { let q = clamp(p, vec2i(0), vec2i(i32(size.width), i32(size.height)) - 1); let c = image[u32(q.y) * size.width + u32(q.x)]; return c.xyz / max(c.w, 1.0); }
@fragment fn color(@builtin(position) p: vec4f) -> @location(0) vec4f {
  let g = p.xy / size.screen * vec2f(f32(size.width), f32(size.height)) - 0.5; let i = vec2i(floor(g)); let f = g - floor(g); var c = mix(mix(at(i), at(i + vec2i(1, 0)), f.x), mix(at(i + vec2i(0, 1)), at(i + vec2i(1, 1)), f.x), f.y) * 0.95;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14); return vec4f(pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)), 1.0);
}`;
