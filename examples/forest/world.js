import { broadleaf, conifer, fern, grass, random, rock } from './plants.js';

/** The whole scene: eleven meshes and where they stand. The same on every call. */
export async function grow(progress) {
  /* Land */
  const N = 512, SIZE = 900, STEP = SIZE / N, heights = new Float32Array((N + 1) ** 2), land = (x, z) => { const v = x + 40 * Math.sin(z * .011), w = Math.abs(v) / 150, far = Math.max(0, -z - 120) / 300; return 34 * w * w / (1 + .35 * w * w) + 9 * Math.sin(x * .021 + 1) * Math.sin(z * .017) * Math.min(1, w * 2) + 1.1 * Math.sin(x * .13 + z * .07) * Math.sin(z * .11) + .22 * Math.sin(x * .7 + 1.3 * z) * Math.sin(z * .55 - x * .2) + 62 * far * far * (1 + .3 * Math.sin(x * .02)) - 1; };
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) heights[j * (N + 1) + i] = land((i - N / 2) * STEP, (j - N / 2) * STEP);
  /** Height of the triangles, not of the formula, so that nothing floats. */
  const floor = (x, z) => { const a = Math.min(N - 1e-3, Math.max(0, x / STEP + N / 2)), b = Math.min(N - 1e-3, Math.max(0, z / STEP + N / 2)), i = a | 0, j = b | 0, f = a - i, g = b - j, h = (p, q) => heights[(j + q) * (N + 1) + i + p]; return f > g ? h(0, 0) + f * (h(1, 0) - h(0, 0)) + g * (h(1, 1) - h(1, 0)) : h(0, 0) + g * (h(0, 1) - h(0, 0)) + f * (h(1, 1) - h(0, 1)); };
  const ground = { positions: new Float32Array((N + 1) ** 2 * 3), indices: new Uint32Array(N * N * 6) }; for (let j = 0, k = 0, q = 0; j <= N; j++) for (let i = 0; i <= N; i++, k += 3) { ground.positions[k] = (i - N / 2) * STEP; ground.positions[k + 1] = heights[k / 3]; ground.positions[k + 2] = (j - N / 2) * STEP; if (i < N && j < N) { const a = k / 3, b = a + N + 1; ground.indices.set([a, b + 1, a + 1, a, b, b + 1], q); q += 6; } }

  /* Everything that grows, one mesh each */
  const CONIFER = { wood: [.085, .060, .042], green: [.030, .062, .020], pass: .18 }, BIRCH = { wood: [.42, .39, .34], green: [.085, .125, .020], pass: .42 }, kinds = [
    { make: () => ground, wood: [0, 0, 0], green: [0, 0, 0], pass: 0 }, { make: () => conifer(1, 21), ...CONIFER }, { make: () => conifer(2, 16), ...CONIFER }, { make: () => conifer(9, 18), ...CONIFER }, { make: () => conifer(5, 6), ...CONIFER, green: [.040, .080, .022] },
    { make: () => broadleaf(3, 13), ...BIRCH }, { make: () => broadleaf(8, 10), ...BIRCH, green: [.120, .125, .018] }, { make: () => fern(1), wood: [.06, .09, .02], green: [.060, .115, .018], pass: .4 }, { make: () => fern(2), wood: [.06, .09, .02], green: [.075, .120, .020], pass: .4 }, { make: () => grass(1), wood: [0, 0, 0], green: [.085, .130, .026], pass: .4 }, { make: () => rock(1), wood: [.17, .16, .145], green: [0, 0, 0], pass: 0 }];
  const ROCK = 10, geometries = []; for (const [i, k] of kinds.entries()) { await progress?.(i + 1, kinds.length); const g = k.make(); k.first = g.wood ?? g.positions.length; geometries.push(g); }

  const list = [{ mesh: 0, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], id: 0 }], r = random(11), place = (mesh, x, z, size, sink = 0, lean = 0) => { const a = r() * 6.2832, c = Math.cos(a) * size, s = Math.sin(a) * size, l = lean * (r() - .5) * size, m = lean * (r() - .5) * size; list.push({ mesh, matrix: [c, 0, -s, 0, l, size, m, 0, s, 0, c, 0, x, floor(x, z) - sink * size, z, 1], id: list.length << 4 | mesh }); };
  const EYE = [3.5, 0, 46], wide = z => 3.2 + 1.6 * Math.sin(z * .09) + Math.max(0, 14 * Math.exp(-(((z + 30) / 34) ** 2))), glade = (x, z) => Math.abs(x + 40 * Math.sin(z * .011) - 3 * Math.sin(z * .06)) < wide(z);
  for (let z = -SIZE / 2 + 4; z < SIZE / 2 - 4; z += 4.6) for (let x = -SIZE / 2 + 4; x < SIZE / 2 - 4; x += 4.6) { const a = x + (r() - .5) * 4.2, b = z + (r() - .5) * 4.2; if (glade(a, b) || r() < .1 || Math.hypot(a - EYE[0], b - EYE[2]) < 3.5) continue; const leafy = Math.sin(a * .031 + 2) * Math.sin(b * .027) + r() * .9 > 1.0 || Math.abs(a + 40 * Math.sin(b * .011)) < 16 && r() < .22, q = r(); place(leafy ? 5 + (q * 2 | 0) : q < .17 ? 4 : 1 + (r() * 3 | 0), a, b, .72 + .55 * r(), .01, .05); }
  const near = (count, reach, f) => { for (let i = 0; i < count; i++) { const a = r() * 6.2832, q = Math.sqrt(r()) * reach; f(EYE[0] + Math.cos(a) * q, EYE[2] - 25 + Math.sin(a) * q); } };
  near(26000, 80, (x, z) => { if (Math.sin(x * .33) * Math.sin(z * .29) + r() * .8 > .25 && !(glade(x, z) && r() < .55)) place(7 + (r() * 2 | 0), x, z, .7 + .9 * r(), 0, .15); }); near(52000, 62, (x, z) => { if (glade(x, z) || r() < .25) place(9, x, z, .7 + .8 * r(), 0, .3); }); near(900, 85, (x, z) => place(ROCK, x, z, .12 + .9 * r() ** 5, .25, .2));
  return { N, STEP, ROCK, EYE, heights, floor, kinds, geometries, list };
}
