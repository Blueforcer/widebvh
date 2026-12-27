<p align="center">
  <a href="https://blueforcer.github.io/widebvh/examples/forest/"><img src="docs/images/forest.jpg" alt="A forest at sunrise, path traced: ferns and grass in the foreground, light falling through mist between the trees"></a>
</p>

<h1 align="center">widebvh</h1>

<p align="center"><b>Fast ray tracing in WebGPU compute shaders.</b><br>Three billion triangles in the picture above, 68 MB, traced in the browser. <a href="https://blueforcer.github.io/widebvh/examples/forest/">Open the demo</a></p>

<p align="center">
  <a href="https://github.com/Blueforcer/widebvh/actions/workflows/test.yml"><img src="https://github.com/Blueforcer/widebvh/actions/workflows/test.yml/badge.svg" alt="Tests"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT licence"></a>
  <img src="https://img.shields.io/badge/dependencies-0-blue" alt="No dependencies">
</p>

WebGPU has no hardware ray tracing. widebvh gives your compute shaders the next best thing: it builds a tree over your
triangles and hands you three WGSL functions, `bvhClosest(ray)`, `bvhAny(ray)` and `bvhNearest(point, reach)`. What you
do with them is up to you: path tracing, shadows, reflections, ambient occlusion, light baking, line of sight, collisions, sound.

* **Fast.** 1.5 to 2.1 times the bounce rays of the fastest other WebGPU library
  [in every scene measured](#how-fast-is-it), on two large cards and on a tiny integrated one.
* **Quick to build.** 2.4 million triangles in half a second. The work is spread over web workers, without special headers,
  and the page itself pauses for no more than about a tenth of a second.
* **Or built on the graphics card**, for geometry that changes every frame: [a million triangles in one to three milliseconds](#geometry-that-lives-on-the-graphics-card)
  on a large card, without optional GPU features.
* **Watertight.** No ray slips through between two triangles that share an edge.
* **Small in memory.** About 11 bytes per triangle for the tree, plus 48 for its corners.
* **Instances** with any matrix, moved every frame, near ones visited first. **Refit** for meshes that deform.
* **Independent.** Plain JavaScript modules and WGSL. No dependencies, no build step, no files to host, no optional GPU
  features. Works next to three.js, Babylon.js or your own engine.

## Getting started

```sh
npm install github:Blueforcer/widebvh
```

```js
import { buildMesh, BvhScene, requiredLimits } from 'widebvh';

// 1. Build the tree. Positions and indices as in three.js or glTF
const mesh = await buildMesh({ positions, indices });

// 2. Upload it
const adapter = await navigator.gpu.requestAdapter();
const device = await adapter.requestDevice({ requiredLimits: requiredLimits(adapter) });
const scene = new BvhScene(device, { meshes: [mesh] });

// 3. Trace rays in your own shader
const module = device.createShaderModule({ code: scene.wgsl() + /* wgsl */`
  @group(1) @binding(0) var picture: texture_storage_2d<rgba8unorm, write>;

  @compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
    let uv = (vec2f(id.xy) + 0.5) / 512.0 - 1.0;
    let ray = BvhRay(vec3f(0.0, 0.0, 3.0), 0.0, normalize(vec3f(uv.x, -uv.y, -2.0)), 1e30);
    let hit = bvhClosest(ray);
    let color = select(vec3f(0.0), bvhNormal(hit) * 0.5 + 0.5, hit.triangle != BVH_MISS);
    textureStore(picture, id.xy, vec4f(color, 1.0));
  }` });

const pipeline = device.createComputePipeline({ layout: 'auto', compute: { module } });
const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: scene.bindEntries() });
```

[examples/hello](examples/hello/index.html) is the whole program with light and shadow,
[examples/forest](examples/forest) the path tracer from the picture, with a denoiser that keeps it calm while you walk.
`npm start` serves both.

### With three.js

```js
const { position } = geometry.attributes;
const mesh = await buildMesh({ positions: position.array, indices: geometry.index?.array });
```

For interleaved attributes pass `stride` and `offset`. The matrices of `setInstances` have the layout of `Matrix4.elements`.

### Geometry that stands still

A building or a level is built once and traced for hours. Two options spend more on the tree to save it in the shader:

```js
const mesh = await buildMesh({ positions, indices }, { optimize: true, split: 0.3 });
```

* `optimize` moves badly placed nodes to where they cost least. That is three to four times the work of a plain build, and
  one worker does all of it.
* `split` puts long thin triangles that lie askew, such as struts, cables and beams, into the tree in up to 16 pieces.
  `0.3` adds three tenths more entries, each costs 48 bytes and its part of the tree. The page itself pauses for
  another tenth of a second per million triangles.

Rays hit exactly what they hit without them. This is how much less time they take on a Radeon RX 9070 XT, camera, bounce
and shadow rays:

| | `optimize` | `split: 0.3` | Both |
|---|--:|--:|--:|
| Sponza | −21, −15, −14 % | −1, −8, +8 % | −22, −16, −14 % |
| Girders | −5, −4, −12 % | −39, −42, −50 % | −42, −47, −53 % |
| Wood | −1, 0, −1 % | −5, −7, −2 % | −4, −7, −2 % |
| Dragon with cloth | 0, +3, −2 % | −1, 0, +4 % | 0, 0, +2 % |
| Random triangles | +1, −6, +57 % | −23, −25, +15 % | −20, −27, −20 % |

Finely meshed surfaces gain nothing, and now and then one kind of ray even loses, so try it with your own mesh before
you pay for it. [docs/benchmark.md](docs/benchmark.md#options-of-buildmesh) has the build times.

## In the shader

```wgsl
struct BvhRay { origin: vec3f, tMin: f32, direction: vec3f, tMax: f32 }
struct BvhHit { t: f32, u: f32, v: f32, triangle: u32, instance: u32, place: u32, instancePlace: u32 }

fn bvhClosest(ray: BvhRay) -> BvhHit   // nearest hit, hit.triangle is BVH_MISS if there is none
fn bvhAny(ray: BvhRay) -> bool         // is anything in the way? Faster, for shadows
fn bvhNormal(hit: BvhHit) -> vec3f     // unit normal of the triangle in the world
fn bvhPoint(hit: BvhHit) -> vec3f      // place of the hit in the world

fn bvhNearest(point: vec3f, reach: f32) -> BvhHit   // nearest point on any triangle, hit.t is the distance
```

`hit.triangle` is the number of the triangle in your own data, `hit.u` and `hit.v` are the weights of its second and
third corner. With them you fetch and blend whatever you need, for example a normal:

```wgsl
let i = vec3u(indices[hit.triangle * 3], indices[hit.triangle * 3 + 1], indices[hit.triangle * 3 + 2]);
let n = normalize(normals[i.x] * (1.0 - hit.u - hit.v) + normals[i.y] * hit.u + normals[i.z] * hit.v);
```

The direction does not have to be a unit vector; `t` counts in lengths of it. Scenes with instances take a mask as the
last argument: `bvhClosest(ray, 0xffffffffu)`.

`bvhNearest` asks how far it is to the surface and where: for collisions, distance fields, projecting one mesh onto
another, or light that fades near walls. Keep `reach` as short as you can, nothing beyond it costs time. It works with
instances too, distances are those of the world even if an instance is stretched or sheared.

`scene.wgsl(options)` adapts the text to your needs:

| Option | Default | |
|---|---|---|
| `group`, `binding` | `0`, `0` | Bind group and first of the two bindings |
| `prefix` | `'bvh'` | Start of all names. With another one several scenes fit into one shader |
| `cull` | `'none'` | `'back'` or `'front'` skips triangles seen from that side |
| `accept` | | Name of a WGSL function that may refuse a hit, for leaves and fences |
| `watertight` | `true` | `false` is 4 to 20 % faster for bounce rays, but now and then a ray slips through an edge |

```js
scene.wgsl({ accept: 'opaque' }) + `
  fn opaque(triangle: u32, instance: u32, u: f32, v: f32) -> bool { return alphaAt(triangle, u, v) > 0.5; }`
```

## Many objects, moving objects

```js
const scene = new BvhScene(device, { meshes: [tree, rock], maxInstances: 10000 });
scene.setInstances([
  { mesh: 0, matrix: treeMatrix },
  { mesh: 1, matrix: rockMatrix, id: 42, mask: 0b01 },
]);
```

Every mesh is stored once, no matter how often it appears. Call `setInstances` whenever something moves; `id` comes
back as `hit.instance`, and rays only see instances that share a bit with their mask.

A mesh that changes its shape but not its triangles can keep its tree:

```js
refitMesh(mesh, { positions: moved, indices });
scene.updateMesh(0, mesh);
```

That is many times faster than a build. The more the shape changes the slower the rays get, so rebuild now and then.

### Geometry that lives on the graphics card

Skinned figures, cloth, particles, terrain from a compute shader: if the corners are on the card anyway, build the tree
there too. Nothing comes back to the processor, and the triangles may be completely different ones every frame.

```js
const scene = new BvhScene(device, { meshes: [{ maxTriangles: 200000 }] });
const builder = await BvhBuilder.create(device, { maxTriangles: 200000 });
const build = builder.prepare(scene, 0, { positions: positionBuffer, indices: indexBuffer });

// Every frame, in a compute pass of yours: move the corners, build, trace
build.encode(pass);
```

Both buffers need the usage `STORAGE`. The other options are those of `buildMesh`, plus `indexFormat: 'uint16'` and
`count`; `build.setCount(n)` changes the number of triangles later. In a scene with instances such a mesh also needs
`bounds`, the box it will never leave, because the processor does not get to see its corners.

One builder serves any number of meshes, one after the other, even within one pass. It holds about 113 bytes per
triangle, and with the limits every device has it takes up to 1.4 million of them, with `requiredLimits` up to 12 million.

| | Triangles | GeForce RTX 5090 | Radeon RX 9070 XT | Integrated Radeon, 2 compute units |
|---|--:|--:|--:|--:|
| Dragon with cloth | 134,995 | 0.6 ms | 1.03 ms | 9.38 ms |
| Sponza | 262,267 | 0.78 ms | 1.5 ms | 16 ms |
| Random triangles | 1,000,000 | 1.05 ms | 2.79 ms | 74 ms |
| Wood | 2,397,200 | 1.91 ms | 5.57 ms | 161 ms |

Compared with the tree from the processor, bounce rays run between a fifth slower and a seventh faster, and shadow rays in a
heap of random triangles up to a third slower. So geometry that stands still is better off with `buildMesh`.

## In JavaScript

| | |
|---|---|
| `buildMesh(geometry, options)` | Tree over triangles. Promise, or the result at once with `workers: 0`. [`optimize` and `split`](#geometry-that-stands-still) for faster rays |
| `buildBVH(bounds, count, options)` | Tree over any boxes: spheres, curves, particles. `order` tells you which primitive went where |
| `refitMesh(mesh, geometry)` | Same tree, new corners |
| `raycast(mesh, origin, direction, tMin, tMax)` | One ray on the processor, for picking |
| `nearestPoint(mesh, point, reach)` | Nearest point of the surface, on the processor |
| `new BvhScene(device, { meshes, maxInstances })` | The buffers, `wgsl()`, `bindEntries()`, `layoutEntries()`, `setInstances()`, `updateMesh()`, `setBounds()`, `destroy()` |
| `traversalWGSL(options)` | Only the shader text, for buffers of your own |
| `await BvhBuilder.create(device, { maxTriangles })` | Builder on the graphics card. `prepare(scene, index, buffers)` returns `{ encode(pass), setCount(count), destroy() }` |
| `requiredLimits(adapter)` | Ask for these, otherwise a buffer ends at 128 MB, or about 2.7 million triangles |

[index.d.ts](index.d.ts) describes every option, [docs/format.md](docs/format.md) every bit in the buffers.

**Node.** Trees can be built ahead of time: `buildMesh(geometry, { createWorker: createNodeWorker })` with
`import { createNodeWorker } from 'widebvh/node'`. Save `nodes` and `triangles` and load them as they are.

**Content security policy.** Workers start from a blob. If your page forbids that, serve the text of `workerSource()`
as a file and pass `createWorker: () => new Worker('/widebvh-worker.js')`, or build with `workers: 0`. WebAssembly needs
`script-src 'wasm-unsafe-eval'`. Without it the builder in JavaScript steps in, about four times slower.

## How fast is it?

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/bench-dark.svg">
  <img src="docs/images/bench-light.svg" alt="Bar chart: bounce rays per second in five scenes on three graphics cards. The numbers are in docs/benchmark.md">
</picture>

Bounce rays are the hard case: they start anywhere and fly in all directions, as in every path tracer after the first
hit. [docs/benchmark.md](docs/benchmark.md) has all numbers: camera, bounce and shadow rays, build times and memory for
every format of the other libraries, and the trees built on the graphics card. The GeForce was measured with widebvh 0.2.0
and has left the computer since. On the Radeon RX 9070 XT the shader of 0.3.0 takes 5 to 9 % less time for bounce rays than
that one.

Where widebvh is **not** ahead: builds on a single thread. The binary tree of @pmndrs/bvh, made by tinybvh, takes about
the same time there, for some meshes a tenth less. Its own eight-wide format takes twice as long.
On the graphics card its LBVH builder makes binary trees sooner, for small meshes in half the time, and its H-PLOC builder
takes between 0.6 and 1.4 times as long as the one here. Bounce rays are 1.4 to 2.1 times as fast in the trees from here as
in the best that either of the two makes.

Please take the numbers for what they are: three graphics cards in one computer, measured by the author of one of the
candidates. You can [run the benchmark](docs/benchmark.md#run-it-yourself) in your browser. If it says something else on
your hardware, open an issue.

## How it works

* **Compressed wide nodes.** Eight children per node with 8 bits per box side, after
  [Ylitie, Karras and Laine 2017](https://research.nvidia.com/publication/2017-07_efficient-incoherent-ray-traversal-gpus-through-compressed-wide-bvhs).
  One visit of 80 bytes replaces about three levels of a binary tree. The order of the slots makes rays meet near
  children first without sorting.
* **A careful builder.** A binary tree by surface area heuristic (16 bins, an exact sweep for the last twelve
  primitives) is folded into eight-wide nodes by dynamic programming, which finds the cheapest of all ways to do it.
  The price of a triangle relative to a node was measured on graphics cards, not guessed.
* **Written twice.** The builder is [C with SIMD](native/kernel.c), compiled to 11 KB of WebAssembly that travel inside a
  module, and [JavaScript](src/kernel.js) for pages that do not allow that. Both make the same tree, bit for bit.
* **Loops that a compiler can count.** WebGPU promises that every loop ends. Where the browser cannot see that, it adds a
  counter of its own to every round, and it sees it only in the plainest `for` loops. So the loops here are written that
  way, and the eight boxes of a node are turned into their bits without a single `exp2` or branch.
* **Shadow rays look for the big target.** Whether anything is in the way is a different question from what is nearest.
  Every node remembers its largest child, and `bvhAny` goes there first.
* **Workers without shared memory.** Each takes a part of the primitives, builds its subtree and reports only the prices
  the folding needs. The result is the same tree a single thread would build.
* **Second thoughts, if you want them.** Halving from the top decides once and never looks back. `optimize` takes out the
  nodes that are too large for what they hold and puts each where the tree grows least, after
  [Bittner, Hapala and Havran 2013](https://doi.org/10.1111/cgf.12000). `split` gives a slanted strut several small boxes
  in place of one large empty one. Every piece stands for the whole triangle, so nothing about a hit changes.
* **No surprises on the graphics card.** The builder there sorts the triangles along a Morton curve and lets neighbours
  grow together (PLOC, after [Meister and Bittner 2018](https://doi.org/10.1109/TVCG.2017.2669983)). Usually that
  happens over the whole list, whose length then has to be counted and compacted in every round. Here blocks of 256 shrink
  to exactly a quarter inside one workgroup each, so all sizes are known before the first step. The folding into eight-wide
  nodes is the same as on the processor, its prices are computed along the way.
* **A watertight test that survives compilers.** The usual sign tests subtract two products, and a compiler may fuse one
  of them into the subtraction, so two neighbouring triangles can both refuse a ray. widebvh compares the products
  instead.
* **Instances are nodes.** A ray visits them in the same near-first order as everything else, and their boxes are
  computed from a few dozen boxes of the mesh rather than from one, so turned objects do not bloat.

## Tests

`npm test` checks the structure of the trees, that both builders and any number of workers make the same one, and compares
the processor with a search through all triangles. It does the same in Chrome on the graphics card: every ray and every
point against every triangle, with instances, masks, culling, refit, and trees built on the card. Thousands of rays aimed exactly at edges and
corners of a closed surface must not get out.

## Browsers

Every browser with [WebGPU](https://caniuse.com/webgpu). Tested so far with Chrome on Windows and Linux.

## Thanks

To Henri Ylitie, Tero Karras and Samuli Laine for the node format, to Jacco Bikker for
[tinybvh](https://github.com/jbikker/tinybvh) and his articles, to Sven Woop, Carsten Benthin and Ingo Wald for the
watertight test, and to Garrett Johnson and Poimandres for [three-mesh-bvh](https://github.com/gkjohnson/three-mesh-bvh)
and [@pmndrs/bvh](https://github.com/pmndrs/bvh), which are excellent and do much that this library does not, such as
ready-made parts for three.js and Babylon.js. To Daniel Meister and Jiří Bittner for the idea behind the builder on the
graphics card.

widebvh grew out of the ray tracing of a racing game.

## Licence

[MIT](LICENSE)
