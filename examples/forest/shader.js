/**
 * Path tracer on top of the library: sun, sky, mist, up to `BOUNCES` diffuse bounces.
 *
 * `exact` traces whole paths and adds them up: the true picture, but it needs hundreds per pixel to become calm.
 * For a picture that is calm at once the light is split, because its parts behave in different ways (denoise.js joins them):
 * `sharp` What the eye hits, its colour, sun and shadow. Full of detail, nearly free of grain, few rays. On a fine grid.
 * `soft`  Light in the mist and light from the surroundings. All of the grain and most of the rays, but no fine detail once
 *         the colour of the surface is taken out. On a coarse grid.
 */
export const tracer = (bvh, size) => bvh + /* wgsl */`
struct View { eye: vec3f, frame: u32, x: vec3f, grid: f32, y: vec3f, coarse: f32, z: vec3f, lens: f32, sun: vec3f, focus: f32, size: vec2f, fine: vec2f, wide: vec2f, mist: f32 }
struct Look { wood: vec4f, green: vec4f }
@group(1) @binding(0) var<uniform> view: View;
@group(1) @binding(1) var<storage, read_write> image: array<vec4f>;
@group(1) @binding(2) var<storage, read> looks: array<Look>;
@group(1) @binding(3) var<storage, read> ground: array<f32>;
@group(1) @binding(4) var<storage, read_write> rays: atomic<u32>;
@group(1) @binding(5) var sharpOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(6) var colorOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(7) var mistOut: texture_storage_2d<rgba16float, write>;
@group(1) @binding(8) var bounceOut: texture_storage_2d<rgba16float, write>;
const BOUNCES = 4u;
const FAR = 1500.0;
const SUN = vec3f(17.0, 11.0, 6.2);
const SHINE = vec3f(1.55, 1.40, 0.55);
var<private> seed: vec4u;
var<private> count: u32;
fn random4() -> vec4f { seed = seed * 1664525u + 1013904223u; seed.x += seed.y * seed.w; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y; seed.w += seed.y * seed.z; seed ^= seed >> vec4u(16u); seed.x += seed.y * seed.w; seed.y += seed.z * seed.x; seed.z += seed.x * seed.y; seed.w += seed.y * seed.z; return vec4f(seed >> vec4u(8u)) / 16777216.0; }
/** Numbers that differ as much as possible between neighbours and from frame to frame: less grain than chance for the same rays. */
fn even(px: vec2u) -> vec2f { let p = vec2f(px); let t = f32(view.frame & 1023u); return fract(vec2f(dot(p, vec2f(0.754877666, 0.569840296)) + t * 0.618033989, 52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))) + t * 0.754877666)); }

fn sky(d: vec3f) -> vec3f {
  let up = max(d.y, 0.0); let m = max(dot(d, view.sun), 0.0);
  let base = mix(vec3f(0.95, 0.82, 0.68), vec3f(0.20, 0.38, 0.72), 1.0 - pow(1.0 - up, 4.0)) * 0.95;
  return base + vec3f(1.0, 0.62, 0.30) * (0.55 * pow(m, 6.0) + 1.2 * pow(m, 60.0)) * (1.0 - 0.6 * up);
}
/** Mist lies in the valley: its density falls with the height. Returns the optical depth along the ray. */
fn mist(o: vec3f, d: vec3f, t: f32) -> f32 { let h = 26.0; let k = d.y / h; let a = view.mist * exp(-(o.y + 6.0) / h); return a * select((1.0 - exp(-k * t)) / k, t, abs(k * t) < 1e-3); }
fn sunRay(o: vec3f) -> BvhRay { let r = random4(); let a = r.x * 6.2831853; let q = sqrt(r.y) * 0.012; let x = normalize(cross(view.sun, vec3f(0.0, 1.0, 0.0))); return BvhRay(o, 0.002, normalize(view.sun + q * (x * cos(a) + cross(view.sun, x) * sin(a))), 2000.0); }
/** Light the mist sends along the ray: one point on the way, lit by the sun if nothing stands between. */
fn glow(o: vec3f, d: vec3f, t: f32, veil: f32, s: f32) -> vec3f {
  let q = -log(1.0 - s * veil); var a = 0.0; var b = t; for (var i = 0; i < 12; i++) { let m = 0.5 * (a + b); if (mist(o, d, m) < q) { a = m; } else { b = m; } }
  let phase = mix(0.0796, 0.0796 * 0.51 / pow(1.49 - 1.4 * dot(d, view.sun), 1.5), 0.62); count++; return vec3f(0.30, 0.34, 0.38) * 0.7 + select(SUN * phase, vec3f(0.0), bvhAny(sunRay(o + d * a), 0xffffffffu));
}
fn slope(p: vec2f) -> vec3f { let g = clamp(p / ${size.step.toFixed(6)} + ${(size.n / 2).toFixed(1)}, vec2f(1.0), vec2f(${(size.n - 2).toFixed(1)})); let i = vec2u(g); let f = fract(g); let W = ${size.n + 1}u;
  let c = i.y * W + i.x; let gx = mix(ground[c + 1u] - ground[c - 1u], ground[c + 2u] - ground[c], f.x); let gz = mix(ground[c + W] - ground[c - W], ground[c + 2u * W] - ground[c], f.y); return normalize(vec3f(-gx, ${(2 * size.step).toFixed(6)}, -gz)); }
fn noise(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f); let h = fract(sin(vec4f(dot(i, vec2f(127.1, 311.7)), dot(i + vec2f(1.0, 0.0), vec2f(127.1, 311.7)), dot(i + vec2f(0.0, 1.0), vec2f(127.1, 311.7)), dot(i + 1.0, vec2f(127.1, 311.7)))) * 43758.547); return mix(mix(h.x, h.y, u.x), mix(h.z, h.w, u.x), u.y); }

/** through: share of the light that passes a leaf. */
struct Surface { at: vec3f, through: f32, n: vec3f, leaf: bool, color: vec3f }
fn surface(hit: BvhHit, o: vec3f, d: vec3f) -> Surface {
  let mesh = hit.instance & 15u; let own = hit.instance >> 4u; let look = looks[mesh]; let leaf = hit.triangle >= u32(look.wood.w); let world = o + d * hit.t; var n = bvhNormal(hit); var color: vec3f;
  if (mesh == 0u) {
    n = slope(world.xz); let k = noise(world.xz * 0.35) * 0.6 + noise(world.xz * 2.3) * 0.4; let fine = noise(world.xz * 19.0) * 0.6 + noise(world.xz * 47.0) * 0.4; color = mix(vec3f(0.075, 0.052, 0.030), vec3f(0.060, 0.100, 0.022), smoothstep(0.35, 0.62, k)) * (0.45 + 1.1 * fine); let bump = vec2f(noise(world.xz * 31.0) - 0.5, noise(world.zx * 29.0) - 0.5) * 0.55; n = normalize(n + vec3f(bump.x, 0.0, bump.y)); if (n.y < 0.80) { color = mix(color, vec3f(0.20, 0.19, 0.175) * (0.5 + 0.8 * fine), smoothstep(0.80, 0.70, n.y)); }
  } else {
    let h = fract(sin(vec3f(f32(own % 9973u)) * vec3f(12.9898, 78.233, 37.719)) * 43758.547); let leafTone = fract(sin(f32(hit.triangle / 2u % 9973u) * 91.17) * 43758.547); color = select(look.wood.xyz * (0.6 + 0.8 * noise(vec2f(world.y * 9.0, dot(world.xz, vec2f(21.0, 17.0))))), look.green.xyz * (0.65 + 0.7 * leafTone) * mix(vec3f(0.80, 0.92, 0.75), vec3f(1.30, 1.06, 0.85), h.x), leaf);
    if (mesh == ${size.rock}u) { let moss = smoothstep(0.25, 0.75, n.y * sign(dot(n, vec3f(0.0, 1.0, 0.0))) + 0.7 * (noise(world.xz * 5.0) - 0.5)); color = mix(color, vec3f(0.07, 0.11, 0.025), moss); }
  }
  return Surface(world, select(0.0, look.green.w, leaf && mesh != 0u), select(n, -n, dot(n, d) > 0.0), leaf && mesh != 0u, color);
}
fn sunlight(s: Surface) -> vec3f {
  let facing = dot(s.n, view.sun); let lit = select(max(facing, 0.0), max(facing, 0.0) * (1.0 - s.through) + max(-facing, 0.0) * s.through, s.leaf); if (lit <= 0.0) { return vec3f(0.0); }
  count++; if (bvhAny(sunRay(s.at + s.n * select(-0.002, 0.002, facing > 0.0)), 0xffffffffu)) { return vec3f(0.0); } return select(s.color, s.color * SHINE, facing < 0.0) * SUN * lit * 0.75 * exp(-mist(s.at + s.n * 0.002, view.sun, 400.0));
}
/** What light from the surroundings is multiplied with, about: more of it comes from above. Taken out before the grain is averaged and put back behind it. */
fn tone(s: Surface) -> vec3f { return s.color * ((1.0 - s.through) * (0.55 + 0.45 * s.n.y) + s.through * SHINE * (0.55 - 0.45 * s.n.y)); }

struct Ray { o: vec3f, d: vec3f }
/** Through a spot of the picture, from a random point of the lens. */
fn eyeRay(at: vec2f) -> Ray { let r = random4(); let uv = (at - 0.5 * view.size) / view.size.y; let d = normalize(view.z + view.x * uv.x - view.y * uv.y); let sharp = view.eye + d * view.focus / dot(d, view.z); let o = view.eye + (view.x * cos(r.w * 6.2831853) + view.y * sin(r.w * 6.2831853)) * sqrt(r.z) * view.lens / length(view.x); return Ray(o, normalize(sharp - o)); }
fn closest(r: Ray) -> BvhHit { count++; return bvhClosest(BvhRay(r.o, 0.001, r.d, 3000.0), 0xffffffffu); }
/** Everything that arrives at a surface from around it, times its colour. r: two numbers for the first direction. */
fn around(first: Surface, r0: vec2f) -> vec3f {
  var s = first; var light = vec3f(0.0); var weight = vec3f(1.0); var r = vec4f(r0, random4().zw);
  for (var bounce = 0u; bounce < BOUNCES; bounce++) {
    let z = r.x * 2.0 - 1.0; let a = r.y * 6.2831853; let ball = vec3f(sqrt(max(0.0, 1.0 - z * z)) * vec2f(cos(a), sin(a)), z) * 0.999; var way: Ray; if (r.z < s.through) { way = Ray(s.at - s.n * 0.002, normalize(-s.n + ball)); weight *= s.color * SHINE; } else { way = Ray(s.at + s.n * 0.002, normalize(s.n + ball)); weight *= s.color; }
    if (bounce > 0u) { let keep = clamp(max(weight.x, max(weight.y, weight.z)) * 2.0, 0.05, 1.0); if (r.w > keep) { break; } weight /= keep; }
    let hit = closest(way); if (bounce == 0u) { let t = min(hit.t, FAR); let veil = 1.0 - exp(-mist(way.o, way.d, t)); light += weight * veil * glow(way.o, way.d, t, veil, random4().x); weight *= 1.0 - veil; }
    if (hit.triangle == BVH_MISS) { light += weight * sky(way.d); break; } s = surface(hit, way.o, way.d); light += weight * sunlight(s); r = random4();
  }
  return min(light, vec3f(6.0));   // One stray bright path must not leave a dot for hundreds of samples
}

@compute @workgroup_size(8, 8) fn sharp(@builtin(global_invocation_id) id: vec3u) {
  let corner = vec2f(id.xy) * view.grid; if (any(corner >= view.size)) { return; } seed = vec4u(id.xy, view.frame, 77u); _ = random4(); let way = eyeRay(corner + view.fine); let hit = closest(way); let t = min(hit.t, FAR); let veil = 1.0 - exp(-mist(way.o, way.d, t)); var light: vec3f; var color = vec3f(0.0);
  if (hit.triangle == BVH_MISS) { light = sky(way.d); } else { let s = surface(hit, way.o, way.d); light = sunlight(s); color = tone(s); } atomicAdd(&rays, count);
  textureStore(sharpOut, id.xy, vec4f(min(light * (1.0 - veil), vec3f(12.0)), t)); textureStore(colorOut, id.xy, vec4f(color * (1.0 - veil), veil));
}
@compute @workgroup_size(8, 8) fn soft(@builtin(global_invocation_id) id: vec3u) {
  let corner = vec2f(id.xy) * view.coarse; if (any(corner >= view.size)) { return; } seed = vec4u(id.xy, view.frame, 78u); _ = random4(); let e = even(id.xy); let way = eyeRay(min(corner + view.wide, view.size)); let hit = closest(way); let t = min(hit.t, FAR); let veil = 1.0 - exp(-mist(way.o, way.d, t)); var light = vec4f(0.0);
  if (hit.triangle != BVH_MISS) { let s = surface(hit, way.o, way.d); light = vec4f(around(s, e.yx) / max(tone(s), vec3f(1e-3)), 1.0); } textureStore(mistOut, id.xy, vec4f(glow(way.o, way.d, t, veil, e.x), t)); textureStore(bounceOut, id.xy, light); atomicAdd(&rays, count);
}
@compute @workgroup_size(8, 8) fn exact(@builtin(global_invocation_id) id: vec3u) {
  let at = vec2f(id.xy) * view.grid + view.fine; if (any(at >= view.size)) { return; } seed = vec4u(id.xy, view.frame, 79u); _ = random4(); let e = even(id.xy); let way = eyeRay(at); let hit = closest(way); let t = min(hit.t, FAR); let veil = 1.0 - exp(-mist(way.o, way.d, t)); var light: vec3f;
  if (hit.triangle == BVH_MISS) { light = sky(way.d); } else { let s = surface(hit, way.o, way.d); light = min(sunlight(s), vec3f(12.0)) + around(s, e.yx); } light = light * (1.0 - veil) + veil * glow(way.o, way.d, t, veil, e.x); atomicAdd(&rays, count);
  image[u32(at.y) * u32(view.size.x) + u32(at.x)] += vec4f(light, 1.0);
}`;
