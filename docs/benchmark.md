# Benchmark

How many rays per second do the libraries for WebGPU trace, given the same triangles and the same rays?

## Method

* **The same rays for everyone.** 2²⁰ camera rays, one bounce in a random direction from each point they hit, and one
  shadow ray from there to the sun. They are made once and lie in a buffer, so only the traversal is measured, not
  shading or random numbers.
* **Time of the graphics card**, from timestamp queries around one compute pass. The libraries take turns, and the
  table shows the median of 15 rounds (5 on the integrated card).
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
| widebvh | 7,942 | 4,287 | 8,866 | 36 ms | 7.7 MB |
| widebvh, watertight: false | **8,780** | **4,586** | **9,256** | 36 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 4,844 | 2,084 | 4,492 | 56 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 5,792 | 2,412 | 6,223 | 97 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 4,446 | 1,968 | 4,061 | 46 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 4,948 | 2,373 | 4,305 | 61 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 5,269 | 2,326 | 4,847 | 87 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 6,124 | 2,549 | 6,306 | 84 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 3,818 | 1,513 | 3,507 | 150 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 2,500 | 1,159 | 4,667 | 57 ms | 14.8 MB |
| widebvh, watertight: false | **2,673** | **1,283** | **4,842** | 57 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 1,629 | 615 | 2,579 | 100 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 1,782 | 734 | 3,508 | 212 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 1,524 | 589 | 2,156 | 86 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 1,784 | 665 | 2,406 | 73 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 1,770 | 674 | 2,813 | 128 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 1,907 | 771 | 3,728 | 159 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 976 | 344 | 1,284 | 297 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,654 | 889 | 3,234 | 469 ms | 141.9 MB |
| widebvh, watertight: false | **1,692** | **928** | **3,428** | 469 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 932 | 391 | 1,224 | 1,066 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 1,007 | 455 | 1,851 | 1,804 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 864 | 369 | 1,289 | 967 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 1,068 | 432 | 1,412 | 946 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 1,098 | 475 | 1,600 | 1,490 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 1,082 | 481 | 1,957 | 1,657 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 662 | 238 | 951 | 2,595 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,279 | 578 | 8,221 | 215 ms | 60.3 MB |
| widebvh, watertight: false | **1,348** | **621** | **8,592** | 215 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 900 | 147 | 1,652 | 573 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 844 | 314 | 2,321 | 849 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 816 | 142 | 3,820 | 460 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 963 | 149 | 4,217 | 409 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 613 | 242 | 2,068 | 725 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 931 | 331 | 2,512 | 839 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 416 | 118 | 1,190 | 1,076 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 270 | 143 | 388 | 265 ms | 68.4 MB |
| widebvh, watertight: false | **286** | **151** | **419** | 265 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 108 | 66 | 170 | 431 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 179 | 41 | 186 | 687 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 109 | 68 | 175 | 409 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 124 | 79 | 185 | 374 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 161 | 42 | 182 | 555 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 192 | 45 | 197 | 666 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 133 | 72 | 173 | 1,181 ms | 96.8 MB |


### Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 76 | 35 | 91 | 36 ms | 7.7 MB |
| widebvh, watertight: false | **80** | **41** | **102** | 36 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 31 | 14 | 41 | 54 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 47 | 20 | 66 | 93 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 33 | 14 | 41 | 43 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 39 | 17 | 49 | 41 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 50 | 20 | 57 | 68 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 51 | 21 | 76 | 80 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 45 | 15 | 61 | 157 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 20 | 8.7 | 39 | 58 ms | 14.8 MB |
| widebvh, watertight: false | **23** | **10** | **41** | 58 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 11 | 4 | 17 | 92 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 15 | 4.9 | 31 | 173 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 11 | 4 | 16 | 94 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 13 | 4.7 | 19 | 82 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 16 | 4.6 | 24 | 120 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 16 | 5 | 33 | 155 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 12 | 2.8 | 19 | 293 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 13 | 6.9 | 25 | 470 ms | 141.9 MB |
| widebvh, watertight: false | **14** | **7.8** | **28** | 470 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 5.9 | 2.5 | 8.4 | 1,048 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 8 | 3.2 | 16 | 1,769 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 6 | 2.5 | 8.9 | 936 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 7.5 | 3.1 | 11 | 947 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 11 | 3.7 | 13 | 1,510 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 8.5 | 3.3 | 16 | 1,632 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 8 | 2.1 | 11 | 2,579 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 10 | 4.2 | **66** | 202 ms | 60.3 MB |
| widebvh, watertight: false | **11** | **4.7** | 65 | 202 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 4.6 | 1.1 | 9.6 | 501 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 6.9 | 2.2 | 20 | 818 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 4.7 | 1.1 | 23 | 459 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 5.9 | 1.3 | 29 | 399 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 5.8 | 1.8 | 18 | 707 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 7.5 | 2.2 | 21 | 790 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 5.6 | 1 | 19 | 1,072 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 2 | 1 | 3.3 | 262 ms | 68.4 MB |
| widebvh, watertight: false | **2.3** | **1.1** | **3.6** | 262 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 0.8 | 0.4 | 1.2 | 420 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 1.4 | 0.3 | 1.5 | 688 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 0.9 | 0.5 | 1.2 | 424 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 1 | 0.5 | 1.5 | 404 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 1.4 | 0.3 | 1.4 | 567 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 1.5 | 0.3 | 1.6 | 695 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 1.5 | 0.6 | 2 | 1,198 ms | 96.8 MB |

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
