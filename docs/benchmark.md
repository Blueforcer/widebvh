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

## Trees built on the graphics card

For geometry that changes every frame, see [the README](../README.md#geometry-that-lives-on-the-graphics-card). The rays are
the same as above.

* **Build** is the time of the graphics card from the corners to the finished tree. The same mesh is built over and over
  for half a second, so that the card is awake, and then the median of 15 builds counts (5 on the integrated card).
* @pmndrs/bvh has two builders, H-PLOC for good trees and LBVH for quick ones. Both make binary trees and need the
  optional feature `subgroups`. Eight-wide nodes are a second step there, out of a tree with at most three triangles per
  leaf, and its time is included. Turning a tree into the quantized format is not included.
* **Memory** counts what is reserved. A tree from the card may need up to a third as many nodes as it has triangles, and
  only the card knows how many it became. On top of that comes the working memory of the builder, 113 bytes per triangle.
* The first row of each table is the tree from the processor, for comparison. Bold are the best among the others.

### Built on the card: GeForce RTX 5090

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 7,699 | 4,234 | 8,653 | 35 ms | 7.7 MB |
| widebvh, built on the card | **7,996** | **3,440** | **8,832** | 0.6 ms | 10.1 MB |
| @pmndrs/bvh, H-PLOC, quantized | 4,119 | 1,749 | 4,075 | 0.59 ms | 8.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 4,520 | 2,116 | 4,311 | 0.63 ms | 11.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 5,552 | 2,344 | 6,131 | 1.76 ms | 7.5 MB |
| @pmndrs/bvh, LBVH, quantized | 3,821 | 1,739 | 3,691 | 0.32 ms | 9 MB |
| @pmndrs/bvh, LBVH, f32 | 4,191 | 2,107 | 3,872 | 0.33 ms | 11.6 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 5,765 | 2,252 | 5,880 | 1.51 ms | 7.5 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 2,490 | 1,161 | 4,651 | 60 ms | 14.8 MB |
| widebvh, built on the card | **2,999** | **1,250** | **5,834** | 0.78 ms | 19.6 MB |
| @pmndrs/bvh, H-PLOC, quantized | 1,306 | 529 | 2,876 | 0.67 ms | 16.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 1,509 | 598 | 3,110 | 0.67 ms | 21.2 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 2,262 | 826 | 4,326 | 2.26 ms | 14.6 MB |
| @pmndrs/bvh, LBVH, quantized | 1,092 | 426 | 1,854 | 0.41 ms | 17.2 MB |
| @pmndrs/bvh, LBVH, f32 | 1,272 | 479 | 2,071 | 0.41 ms | 21.9 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 1,596 | 702 | 2,925 | 1.96 ms | 14.7 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 1,667 | 894 | 3,239 | 461 ms | 141.9 MB |
| widebvh, built on the card | **1,538** | **767** | **2,825** | 1.91 ms | 179 MB |
| @pmndrs/bvh, H-PLOC, quantized | 876 | 375 | 1,278 | 2.6 ms | 178 MB |
| @pmndrs/bvh, H-PLOC, f32 | 1,055 | 440 | 1,392 | 2.6 ms | 241 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 1,119 | 519 | 1,987 | 6.22 ms | 133.8 MB |
| @pmndrs/bvh, LBVH, quantized | 834 | 341 | 1,204 | 1.96 ms | 179 MB |
| @pmndrs/bvh, LBVH, f32 | 1,023 | 401 | 1,322 | 1.95 ms | 243 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 1,111 | 480 | 1,811 | 5.52 ms | 133 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 1,281 | 573 | 8,113 | 210 ms | 60.3 MB |
| widebvh, built on the card | **1,305** | **543** | **5,617** | 1.05 ms | 74.7 MB |
| @pmndrs/bvh, H-PLOC, quantized | 836 | 167 | 4,182 | 1.25 ms | 77.1 MB |
| @pmndrs/bvh, H-PLOC, f32 | 992 | 175 | 4,718 | 1.25 ms | 106.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 1,107 | 395 | 1,969 | 3.22 ms | 56.1 MB |
| @pmndrs/bvh, LBVH, quantized | 730 | 122 | 3,671 | 0.93 ms | 76.3 MB |
| @pmndrs/bvh, LBVH, f32 | 864 | 125 | 4,181 | 0.94 ms | 104.5 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 882 | 323 | 2,489 | 2.67 ms | 56.3 MB |

### Built on the card: Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 82 | 38 | 101 | 35 ms | 7.7 MB |
| widebvh, built on the card | **73** | **31** | **110** | 9.2 ms | 10.1 MB |
| @pmndrs/bvh, H-PLOC, quantized | 31 | 12 | 43 | 10 ms | 8.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 38 | 15 | 52 | 10 ms | 11.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 53 | 19 | 78 | 22 ms | 7.5 MB |
| @pmndrs/bvh, LBVH, quantized | 30 | 12 | 41 | 7.65 ms | 9 MB |
| @pmndrs/bvh, LBVH, f32 | 36 | 15 | 49 | 7.66 ms | 11.6 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 52 | 18 | 71 | 21 ms | 7.5 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 21 | 8.7 | 41 | 57 ms | 14.8 MB |
| widebvh, built on the card | **26** | **9.5** | **55** | 16 ms | 19.6 MB |
| @pmndrs/bvh, H-PLOC, quantized | 10 | 3.6 | 21 | 18 ms | 16.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 12 | 4.3 | 27 | 18 ms | 21.2 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 19 | 5.5 | 40 | 41 ms | 14.6 MB |
| @pmndrs/bvh, LBVH, quantized | 7.9 | 2.9 | 13 | 13 ms | 17.2 MB |
| @pmndrs/bvh, LBVH, f32 | 9.7 | 3.4 | 16 | 13 ms | 21.9 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 13 | 4.7 | 27 | 37 ms | 14.7 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 13 | 7 | 26 | 480 ms | 141.9 MB |
| widebvh, built on the card | **13** | **6.3** | **25** | 160 ms | 179 MB |
| @pmndrs/bvh, H-PLOC, quantized | 6.2 | 2.6 | 9 | 194 ms | 178 MB |
| @pmndrs/bvh, H-PLOC, f32 | 7.6 | 3.1 | 11 | 194 ms | 241 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 8.8 | 3.6 | 17 | 433 ms | 133.8 MB |
| @pmndrs/bvh, LBVH, quantized | 5.8 | 2.3 | 8.3 | 136 ms | 179 MB |
| @pmndrs/bvh, LBVH, f32 | 7.3 | 2.8 | 10 | 136 ms | 243 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 8.9 | 3.3 | 16 | 379 ms | 133 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 10 | 4.2 | 67 | 204 ms | 60.3 MB |
| widebvh, built on the card | **11** | **4.1** | **50** | 74 ms | 74.7 MB |
| @pmndrs/bvh, H-PLOC, quantized | 4.8 | 1.3 | 26 | 96 ms | 77.1 MB |
| @pmndrs/bvh, H-PLOC, f32 | 6.1 | 1.4 | 33 | 94 ms | 106.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 9 | 2.7 | 18 | 206 ms | 56.1 MB |
| @pmndrs/bvh, LBVH, quantized | 4 | 0.9 | 21 | 64 ms | 76.3 MB |
| @pmndrs/bvh, LBVH, f32 | 5.1 | 1.1 | 27 | 65 ms | 104.5 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 7.2 | 2.2 | 22 | 165 ms | 56.3 MB |

## Run it yourself

```sh
cd bench
npm install --ignore-scripts --legacy-peer-deps
cd ..
npm start
```

Then open <http://localhost:8080/bench/>. Query parameters: `scenes=sponza,dragon,wood,soup,forest`, `rounds=25`,
`built=gpu` for the trees built on the graphics card (every scene but the forest), `parts=16` to hand over the rays in
portions. Small cards need that for the forest, otherwise Windows ends the program because it keeps the card busy for too
long. `node bench/run.mjs "scenes=sponza&rounds=9"` does the same in an invisible
Chrome and prints the numbers.

Dragon and Sponza are loaded from the repository of the Khronos Group, everything else is computed.
