/** Everything that grows here, as lists of corners. Each function also says where the wood ends and the leaves begin. */
export const random = seed => () => { seed = seed + 0x6d2b79f5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], norm = a => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const across = d => norm(cross(d, Math.abs(d[1]) < .9 ? [0, 1, 0] : [1, 0, 0]));

class Shape {
  constructor() { this.wood = []; this.green = []; }
  tri(to, a, b, c) { to.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]); }
  /** A tapering tube along the points. */
  tube(points, radius, sides) {
    let last = null; points.forEach((p, i) => {
      const d = norm(add(points[Math.min(i + 1, points.length - 1)], points[Math.max(i - 1, 0)], -1)), x = across(d), y = cross(d, x), r = radius(i / (points.length - 1)), ring = Array.from({ length: sides }, (_, k) => { const a = k / sides * 2 * Math.PI; return add(add(p, x, Math.cos(a) * r), y, Math.sin(a) * r); });
      if (last) for (let k = 0; k < sides; k++) { const n = (k + 1) % sides; this.tri(this.wood, last[k], ring[k], last[n]); this.tri(this.wood, last[n], ring[k], ring[n]); } last = ring;
    });
  }
  /** A leaf of two triangles, bent along its middle. */
  leaf(at, d, side, length, width, bend = .25) { const up = cross(side, d), tip = add(at, d, length), m = add(at, d, length * .45), l = add(add(m, side, width), up, width * bend), r = add(add(m, side, -width), up, width * bend); this.tri(this.green, at, l, tip); this.tri(this.green, at, tip, r); }
  done() { const positions = new Float32Array(this.wood.length + this.green.length); positions.set(this.wood); positions.set(this.green, this.wood.length); return { positions, wood: this.wood.length / 9 }; }
}

export function conifer(seed, height) {
  const r = random(seed), s = new Shape(), lean = [(r() - .5) * .03, 1, (r() - .5) * .03], base = height * .0105 + .05; s.tube(Array.from({ length: 14 }, (_, i) => add([0, -.6, 0], lean, i / 13 * (height + .6))), t => base * (1 - t) ** .8 + .008, 9);
  for (let y = height * (.1 + r() * .08); y < height * .985; y += .22 + .2 * r() * (1 - y / height)) {
    const f = 1 - y / height, reach = height * .2 * f ** .75 * (.75 + .25 * Math.min(1, y / height * 5)) + .12, n = 6 + (r() * 3 | 0), turn = r() * 6.28;
    for (let k = 0; k < n; k++) {
      const a = turn + (k + r() * .6) / n * 6.2832, L = reach * (.65 + .5 * r()), droop = -.12 - .35 * f + r() * .15, out = [Math.cos(a), 0, Math.sin(a)], P = Array.from({ length: 6 }, (_, i) => { const t = i / 5; return [out[0] * L * t + lean[0] * y, y + L * (droop * t + .28 * t * t), out[2] * L * t + lean[2] * y]; }); s.tube(P, t => (.006 + .009 * L) * (1 - t * .85), 3);
      const step = .085; for (let q = L * .08; q < L; q += step) for (const side of [-1, 1]) {
        const t = q / L, i = Math.min(4, t * 5 | 0), at = add(P[i], add(P[i + 1], P[i], -1), t * 5 - i), along = norm(add(P[i + 1], P[i], -1)), wide = cross(along, [0, 1, 0]), length = (.10 + .24 * L * (1 - t) ** .7) * (.7 + .5 * r()), d = norm(add(add(along, wide, side * (.9 + .3 * r())), [0, 1, 0], -.18 + .2 * r())), w = cross(d, [0, 1, 0]), m = Math.max(2, length / .06 | 0);
        for (let j = 0; j < m; j++) { const b = add(at, d, j / m * length), e = add(add(d, w, (j & 1 ? 1 : -1) * (.75 + .5 * r())), [0, 1, 0], (r() - .62) * 1.1), z = norm(e), g = across(z); s.tri(s.green, add(b, g, -.017), add(b, g, .017), add(b, z, .13 + .06 * r())); }
      }
    }
  }
  return s.done();
}

export function broadleaf(seed, height, density = 1) {
  const r = random(seed), s = new Shape(), grow = (at, d, length, radius, level) => {
    const P = [at]; let e = d; const n = level ? 4 : 7; for (let i = 0; i < n; i++) { e = norm(add(add(e, [r() - .5, r() - .5, r() - .5], level ? .35 : .12), [0, 1, 0], level ? .08 : .1)); P.push(add(P[i], e, length / n)); } const end = level < 4 ? .62 : .3; s.tube(P, t => radius * (1 - t * (1 - end)), level ? 4 + (level < 2) * 2 : 9);
    if (level >= 3) { const m = 26 * density * (level - 1) | 0; for (let i = 0; i < m; i++) { const t = r() * n, k = Math.min(n - 1, t | 0), b = add(P[k], add(P[k + 1], P[k], -1), t - k), f = norm(add(add(e, [r() - .5, r() - .5, r() - .5], 2.2), [0, 1, 0], -.1)); s.leaf(b, f, norm(cross(f, [r() - .5, 1, r() - .5])), .10 + .06 * r(), .036 + .018 * r()); } }
    if (level === 4) return; const forks = level ? 3 + (r() * 2 | 0) : 6 + (r() * 3 | 0);
    for (let i = 0; i < forks; i++) { const t = level ? .35 + .65 * (i + r()) / forks : .38 + .62 * (i + r()) / forks, k = Math.min(n - 1, t * n | 0), b = add(P[k], add(P[k + 1], P[k], -1), t * n - k), a = i * 2.4 + r(), x = across(e), y = cross(e, x), spread = .55 + .5 * r(); grow(b, norm(add(add(add([0, 0, 0], e, 1 - spread * .5), x, Math.cos(a) * spread), y, Math.sin(a) * spread)), length * (level ? .62 + .2 * r() : .42 + .2 * r()), radius * end * (.55 + .25 * r()), level + 1); }
  };
  grow([0, -.4, 0], [0, 1, 0], height * .72, height * .011 + .05, 0); return s.done();
}

export function fern(seed) {
  const r = random(seed), s = new Shape(), n = 9 + (r() * 5 | 0); for (let i = 0; i < n; i++) {
    const a = (i + r() * .7) / n * 6.2832, L = .45 + .35 * r(), out = [Math.cos(a), 0, Math.sin(a)], P = Array.from({ length: 7 }, (_, k) => { const t = k / 6; return add([out[0] * L * t, 0, out[2] * L * t], [0, 1, 0], L * (1.1 * t - .95 * t * t)); }); s.tube(P, t => .004 * (1 - t * .8), 3);
    for (let k = 3; k < 26; k++) for (const side of [-1, 1]) { const t = k / 26, j = Math.min(5, t * 6 | 0), at = add(P[j], add(P[j + 1], P[j], -1), t * 6 - j), along = norm(add(P[j + 1], P[j], -1)), wide = norm(cross(along, [0, 1, 0])), l = L * .3 * Math.sin(Math.PI * (t * .85 + .12)); s.leaf(at, norm(add(add([0, 0, 0], wide, side), along, .35)), along, l, l * .13 + .004, .2); }
  }
  return s.done();
}

export function grass(seed) {
  const r = random(seed), s = new Shape(); for (let i = 0; i < 70; i++) { const a = r() * 6.2832, q = Math.sqrt(r()) * .32, h = .1 + .24 * r() * r() + .05, b = [Math.cos(a) * q, -.02, Math.sin(a) * q], c = r() * 6.2832, d = [Math.cos(c), 0, Math.sin(c)], w = [-d[2] * .0035, 0, d[0] * .0035], m = add(add(b, [0, 1, 0], h * .6), d, h * .14), tip = add(add(b, [0, 1, 0], h), d, h * (.35 + .4 * r())); s.tri(s.green, add(b, w, -1), add(b, w), add(m, w, .8)); s.tri(s.green, add(b, w, -1), add(m, w, .8), add(m, w, -.8)); s.tri(s.green, add(m, w, -.8), add(m, w, .8), tip); }
  return s.done();
}

export function rock(seed) {
  const r = random(seed), s = new Shape(), N = 26, wave = Array.from({ length: 14 }, (_, i) => ({ d: norm([r() - .5, r() - .5, r() - .5]), f: 1.5 + i * .9, p: r() * 6.28, a: .3 / (1.5 + i) })), cut = Array.from({ length: 7 }, () => ({ d: norm([r() - .5, r() - .3, r() - .5]), h: .55 + .3 * r() }));
  const at = (i, j) => { const a = i / N * Math.PI, b = j / (2 * N) * 2 * Math.PI, d = [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)], dot = e => d[0] * e[0] + d[1] * e[1] + d[2] * e[2]; let q = 1; for (const c of cut) { const k = dot(c.d); if (k > 0) q = Math.min(q, c.h / k); } for (const w of wave) q += w.a * Math.sin(dot(w.d) * w.f * 2 + w.p) * .5; return [d[0] * q, d[1] * q * .7, d[2] * q]; };
  for (let i = 0; i < N; i++) for (let j = 0; j < 2 * N; j++) { const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1); if (i < N - 1) s.tri(s.wood, a, c, b); if (i) s.tri(s.wood, a, d, c); } return s.done();
}
