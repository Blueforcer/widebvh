/** node bench/report.mjs: tables and pictures for the documentation, from bench/results/*.json. */
import fs from 'node:fs';
const here = new URL('./', import.meta.url), cards = [['nvidia', 'GeForce RTX 5090', 'GeForce RTX 5090', 'widebvh 0.2.0'], ['rx9070xt', 'Radeon RX 9070 XT', 'Radeon RX 9070 XT', ''], ['amd', 'Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)', 'Integrated Radeon', '2 compute units']], read = c => JSON.parse(fs.readFileSync(new URL(`results/${c}.json`, here), 'utf8')), n = x => x.toLocaleString('en'), KIND = ['Camera', 'Bounce', 'Shadow'];
/** The formats of @pmndrs/bvh as one entry: the fastest of them for each kind of ray. */
const rows = t => { const p = t.rows.filter(r => r.name.startsWith('@pmndrs')); return [t.rows[0], { name: '@pmndrs/bvh, fastest of its 6 formats', rate: [0, 1, 2].map(k => Math.max(...p.map(r => r.rate[k]))), buildMs: Math.min(...p.map(r => r.buildMs)) }, t.rows.find(r => r.name.startsWith('three'))]; };

const COLORS = { light: { ink: '#1f2328', soft: '#59636e', line: '#d1d9e0', series: ['#257de0', '#f47230', '#00b894'] }, dark: { ink: '#f0f6fc', soft: '#9198a1', line: '#3d444d', series: ['#338ced', '#e76624', '#00a888'] } }, NAMES = ['widebvh', '@pmndrs/bvh 0.1.5, fastest format', 'three-mesh-bvh 0.10.1'];
for (const [mode, c] of Object.entries(COLORS)) {
  const W = 860, left = 150, H = 62, top = 84, panel = 218, gap = 28, bar = 13; let s = ''; const text = (x, y, t, o = '') => { s += `<text x="${x}" y="${y}" ${o}>${t}</text>`; };
  NAMES.reduce((x, name, i) => { s += `<rect x="${x}" y="10" width="12" height="12" rx="3" fill="${c.series[i]}"/>`; text(x + 18, 20.5, name); return x + 44 + name.length * 7.1; }, left);
  cards.forEach(([id, , title, note], k) => {
    const T = read(id).tables, x = left + k * (panel + gap), most = Math.max(...T.flatMap(t => rows(t).map(r => r?.rate[1] ?? 0))), scale = (panel - 52) / most; text(x, 54, `<tspan font-weight="600">${title}</tspan>${note && `<tspan dx="8" font-size="12" fill="${c.soft}">${note}</tspan>`}`); text(x, 71, 'million bounce rays per second', `fill="${c.soft}" font-size="12"`);
    T.forEach((t, i) => { const y = top + i * H; if (!k) { text(left - 14, y + 19, t.scene.replace(', instanced', ''), 'text-anchor="end"'); text(left - 14, y + 35, t.triangles >= 1e9 ? (t.triangles / 1e9).toFixed(1) + ' billion' : t.triangles >= 1e6 ? (t.triangles / 1e6).toFixed(1) + ' million' : n(Math.round(t.triangles / 1000) * 1000), `text-anchor="end" fill="${c.soft}" font-size="12"`); } rows(t).forEach((r, j) => { const w = Math.max(4, r.rate[1] * scale), Y = y + j * (bar + 2) + 4, q = Math.min(4, w); s += `<path d="M${x} ${Y}h${(w - q).toFixed(1)}a${q} ${q} 0 0 1 ${q} ${q}v${bar - 2 * q}a${q} ${q} 0 0 1 -${q} ${q}h-${(w - q).toFixed(1)}z" fill="${c.series[j]}"/>`; text((x + w + 6).toFixed(1), Y + bar - 2.5, n(r.rate[1]), `font-size="12" fill="${j ? c.soft : c.ink}"${j ? '' : ' font-weight="600"'}`); }); });
    s += `<path d="M${x} ${top}V${top + T.length * H - 8}" stroke="${c.line}"/>`;
  });
  fs.writeFileSync(new URL(`../docs/images/bench-${mode}.svg`, here), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${top + 5 * H}" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,Helvetica,Arial,sans-serif" font-size="14" fill="${c.ink}" role="img" aria-label="Bounce rays per second of three libraries in five scenes on three graphics cards">${s}</svg>\n`);
}

// Trees built on the graphics card: results/<card>-card.json, from `built=gpu`. Rates in bold are the best among those. Options of `buildMesh`: `trees=1`
for (const suffix of ['', '-trees', '-card']) for (const [id, card] of cards) {
  if (!fs.existsSync(new URL(`results/${id}${suffix}.json`, here))) continue; console.log(`\n### ${{ '-card': 'Built on the card: ', '-trees': 'Options: ' }[suffix] ?? ''}${card}\n`);
  for (const t of read(id + suffix).tables) {
    const other = r => suffix === '-card' && r.name.endsWith('on the processor'), best = [0, 1, 2].map(k => Math.max(...t.rows.map(r => other(r) ? 0 : r.rate?.[k] ?? 0)));
    console.log(`**${t.scene}**, ${n(t.triangles)} triangles\n\n| Million rays per second | ${KIND.join(' | ')} | Build | Memory |\n|---|--:|--:|--:|--:|--:|`);
    for (const r of t.rows) console.log(`| ${r.name} | ${r.rate.map((x, k) => x === best[k] && !other(r) ? `**${n(x)}**` : n(x)).join(' | ')} | ${n(r.buildMs)} ms | ${r.MB} MB |`); console.log('');
  }
}
