# Benchmark

How many rays per second do the libraries for WebGPU trace, given the same triangles and the same rays?

## Method

* **The same rays for everyone.** 2²⁰ camera rays, one bounce in a random direction from each point they hit, and one
  shadow ray from there to the sun. They are made once and lie in a buffer, so only the traversal is measured, not
  shading or random numbers.
* **Time of the graphics card**, from timestamp queries around one compute pass. The libraries take turns, and the
  table shows the median of 15 rounds (3 on the integrated card).
* **The answers are compared.** Each library has to report the same distances as widebvh. In the scenes without
  instances at most 15 of a million rays differ, mostly hits right on an edge. In the forest it is up to 0.05 % of the
  bounce rays, since each library rounds differently when it takes a ray into an instance. The functions of
  three-mesh-bvh have no shortest distance, so rays that start on a surface may hit it again: up to 60 in a million, and
  0.5 % of the bounce rays in the forest.
* **Build** is the time until the data is in place, with everything the library offers: widebvh builds in workers,
  @pmndrs/bvh in WebAssembly. **Memory** counts nodes, triangles and instances on the graphics card.

| Scene | Triangles | |
|---|--:|---|
| Dragon with cloth | 134,995 | A scanned figure, [DragonAttenuation](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/DragonAttenuation) |
| Sponza | 262,267 | A building from inside, [Sponza](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/Sponza) |
| Wood | 2,397,200 | Trees and grass as one mesh, thin parts everywhere |
| Random triangles | 1,000,000 | The worst case: every box overlaps many others |
| Forest, instanced | 3,007,492,528 | The scene of the [example](../examples/forest), many instances of a few plants |

The formats of @pmndrs/bvh are all in the tables, the chart in the README shows the fastest of them for each scene.
Versions: three-mesh-bvh 0.10.1 with three.js 0.187, @pmndrs/bvh 0.1.5. Computer: Ryzen 7 9800X3D, Windows 11,
Chrome 159, December 2026.

## Results

"widebvh, watertight: false" trades the guarantee that no ray slips through an edge for speed. It is there because the
other libraries give no such guarantee either.

### GeForce RTX 5090

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 7,973 | 4,181 | 8,583 | 106 ms | 7.7 MB |
| widebvh, watertight: false | **9,107** | **4,439** | **9,010** | 106 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 4,755 | 2,099 | 4,422 | 69 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 5,664 | 2,411 | 6,004 | 126 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 4,462 | 1,984 | 4,011 | 61 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 4,880 | 2,379 | 4,268 | 57 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 5,164 | 2,299 | 4,678 | 100 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 5,927 | 2,540 | 6,255 | 111 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 3,870 | 1,507 | 3,508 | 157 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 2,493 | 1,158 | 4,261 | 146 ms | 14.8 MB |
| widebvh, watertight: false | **2,662** | **1,283** | **4,383** | 146 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 1,629 | 609 | 2,585 | 106 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 1,780 | 725 | 3,506 | 213 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 1,525 | 584 | 2,140 | 101 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 1,763 | 650 | 2,396 | 119 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 1,761 | 667 | 2,795 | 177 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 1,907 | 760 | 3,702 | 209 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 972 | 344 | 1,287 | 303 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,675 | 898 | 3,209 | 833 ms | 141.9 MB |
| widebvh, watertight: false | **1,697** | **931** | **3,384** | 833 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 931 | 394 | 1,224 | 1,063 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 1,006 | 457 | 1,851 | 1,825 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 870 | 370 | 1,286 | 1,002 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 1,059 | 432 | 1,423 | 1,050 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 1,104 | 478 | 1,606 | 1,556 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 1,085 | 483 | 1,949 | 1,704 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 660 | 236 | 952 | 2,631 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,180 | 569 | 3,199 | 415 ms | 60.3 MB |
| widebvh, watertight: false | **1,240** | **610** | 3,292 | 415 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 901 | 147 | 1,660 | 505 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 847 | 315 | 2,310 | 805 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 823 | 144 | 3,787 | 462 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 952 | 148 | **4,215** | 458 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 616 | 243 | 2,075 | 746 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 933 | 332 | 2,503 | 850 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 414 | 116 | 1,181 | 1,100 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 270 | 145 | 393 | 929 ms | 68.4 MB |
| widebvh, watertight: false | **285** | **151** | **418** | 929 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 109 | 68 | 170 | 450 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 178 | 43 | 186 | 747 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 110 | 68 | 174 | 471 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 123 | 80 | 185 | 390 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 161 | 42 | 184 | 594 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 191 | 46 | 197 | 754 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 134 | 72 | 174 | 1,242 ms | 96.8 MB |


### Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 90 | 38 | 123 | 104 ms | 7.7 MB |
| widebvh, watertight: false | **102** | **43** | **135** | 104 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 35 | 14 | 46 | 68 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 55 | 21 | 78 | 111 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 35 | 14 | 45 | 62 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 42 | 17 | 56 | 59 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 54 | 20 | 63 | 75 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 57 | 21 | 81 | 85 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 46 | 15 | 63 | 160 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 21 | 8.6 | 37 | 148 ms | 14.8 MB |
| widebvh, watertight: false | **23** | **10** | **40** | 148 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 11 | 4 | 17 | 123 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 15 | 4.9 | 32 | 240 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 11 | 4 | 16 | 83 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 13 | 4.7 | 20 | 70 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 17 | 4.7 | 25 | 128 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 16 | 5 | 35 | 154 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 12 | 2.8 | 18 | 306 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 14 | 7 | 27 | 832 ms | 141.9 MB |
| widebvh, watertight: false | **15** | **8** | **30** | 832 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 6 | 2.5 | 8.5 | 1,097 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 8.1 | 3.2 | 16 | 1,772 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 6.1 | 2.5 | 9.1 | 978 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 7.7 | 3.1 | 11 | 943 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 11 | 3.7 | 13 | 1,500 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 8.7 | 3.3 | 17 | 1,716 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 8.1 | 2.1 | 11 | 2,670 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 9.6 | 4.1 | 27 | 427 ms | 60.3 MB |
| widebvh, watertight: false | **10** | **4.7** | 28 | 427 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 4.6 | 1.1 | 9.7 | 500 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 6.9 | 2.2 | 21 | 835 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 4.7 | 1.1 | 24 | 458 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 6 | 1.3 | **30** | 441 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 5.9 | 1.8 | 19 | 707 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 7.7 | 2.2 | 23 | 803 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 5.6 | 1 | 19 | 1,092 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 2 | 1 | 3.3 | 806 ms | 68.4 MB |
| widebvh, watertight: false | **2.3** | **1.1** | **3.7** | 806 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 0.8 | 0.4 | 1.2 | 451 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 1.4 | 0.3 | 1.5 | 695 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 0.9 | 0.5 | 1.2 | 432 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 1 | 0.5 | 1.5 | 374 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 1.4 | 0.3 | 1.4 | 608 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 1.5 | 0.3 | 1.6 | 664 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 1.5 | 0.6 | 2 | 1,267 ms | 96.8 MB |

## Run it yourself

```sh
cd bench
npm install --ignore-scripts --legacy-peer-deps
cd ..
npm start
```

Then open <http://localhost:8080/bench/>. Query parameters: `scenes=sponza,dragon,wood,soup,forest`, `rounds=25`,
`parts=16` to hand over the rays in portions. Small cards need that for the forest, otherwise Windows ends the program
because it keeps the card busy for too long. `node bench/run.mjs "scenes=sponza&rounds=9"` does the same in an invisible
Chrome and prints the numbers.

Dragon and Sponza are loaded from the repository of the Khronos Group, everything else is computed.
