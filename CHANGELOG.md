# Changelog

## 0.3.0

- Rays take 5 to 11 % less time in all scenes measured on a Radeon RX 9070 XT, `bvhNearest` 5 to 7 %. On an integrated
  Radeon it is 1 to 7 %. The loops of the traversal have an end the browser can see, so it adds no counters of its own, and
  a node is decoded without `exp2` and with fewer steps. Hits are the same to the last bit, and so is the format of the
  trees.
- `buildMesh` takes `split`: long thin triangles that lie askew go into the tree in up to 16 pieces. Among steel girders
  rays take 40 to 50 % less time with it. Off by default.
- `buildMesh` and `buildBVH` take `optimize`: badly placed nodes move to where they cost least. In Sponza rays take 14 to
  21 % less time with it, the build is three to four times the work. Off by default.
- The benchmark has the Radeon RX 9070 XT as a third graphics card, a scene of girders, and `trees=1` to compare the
  options.
- The benchmark keeps the card busy while it measures. Between short passes some cards drop to half their speed, and the
  numbers jumped between the two.

## 0.2.0

- Trees built on the graphics card, for geometry that changes there every frame: `BvhBuilder`. A scene takes
  `{ maxTriangles, bounds }` in place of a mesh.
- Distance queries: `bvhNearest(point, reach)` in the shader, `nearestPoint(mesh, point, reach)` on the processor.
  `bvhPoint(hit)` tells where in the world a hit is.
- `bvhAny` is faster, up to two and a half times where nearly every ray hits something: every node remembers its largest
  child, and rays that look for any hit start there.
- **The format of the nodes changed for this:** the upper 3 bits of word 4 are taken now. Whoever saved trees has to build
  them again, whoever wrote a traversal of their own has to mask these bits, see docs/format.md.
- Builds take about a quarter of the time on one thread: the builder also exists in C, compiled to WebAssembly with SIMD.
  It travels inside a module, there is no file to host. Pages that do not allow WebAssembly get the same tree from the
  builder in JavaScript.
- Smaller meshes use fewer workers.
- `buildMesh` and `buildBVH` refuse coordinates beyond 1e37 instead of making a tree with infinite boxes.
- `createNodeWorker` works in a process started with `--input-type=module`.
- The forest example shows a calm picture from the first frame on and while walking: the light is split into a sharp and a
  soft part, the soft one is denoised, and the result moves along with the camera. Once the camera rests it still
  becomes the exact picture.
- Corrected the rays per second of the integrated Radeon in the benchmark, they were ten times too high. The test browser
  reported the ticks of the card instead of nanoseconds, and a tick of that card is 10 ns. The numbers of the GeForce and
  how the libraries compare on either card stay the same.

## 0.1.0

First release: builder with workers, WGSL traversal, instances, refit, raycast on the processor.
