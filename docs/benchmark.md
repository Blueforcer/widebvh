# Benchmark

How many rays per second do the libraries for WebGPU trace, given the same triangles and the same rays?

## Method

* **The same rays for everyone.** 2²⁰ camera rays, one bounce in a random direction from each point they hit, and one
  shadow ray from there to the sun. They are made once and lie in a buffer, so only the traversal is measured, not
  shading or random numbers.
* **Time of the graphics card**, from timestamp queries around one compute pass. The libraries take turns, and the
  table shows the median of 15 rounds (5 on the integrated card).
* **A card that is awake.** One pass traces the same rays as often in a row as it takes to fill 40 ms. Cards slow down as
  soon as they have little to do: with a short pause after every pass the Radeon RX 9070 XT takes twice as long for the
  same rays, and it jumps back and forth between the two speeds.
* **The GeForce RTX 5090 is no longer in that computer.** Its numbers are those of widebvh 0.2.0, measured one pass at a
  time after a short warm-up. So compare the libraries on one card, not the cards with each other.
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

### Radeon RX 9070 XT

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 5,017 | 2,015 | 6,301 | 36 ms | 7.7 MB |
| widebvh, watertight: false | **5,420** | **2,244** | **6,936** | 36 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 2,059 | 843 | 2,802 | 61 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 3,042 | 1,129 | 4,288 | 93 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 1,985 | 830 | 2,496 | 57 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 2,786 | 1,117 | 2,994 | 53 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 2,930 | 1,099 | 3,475 | 73 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 3,103 | 1,156 | 4,318 | 81 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 2,516 | 925 | 2,648 | 151 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,151 | 466 | 2,410 | 61 ms | 14.8 MB |
| widebvh, watertight: false | **1,271** | **543** | **2,544** | 61 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 676 | 236 | 1,073 | 97 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 849 | 272 | 1,851 | 184 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 665 | 234 | 915 | 99 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 914 | 310 | 1,267 | 91 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 931 | 242 | 1,461 | 134 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 867 | 278 | 1,885 | 154 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 643 | 178 | 1,019 | 310 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 746 | 380 | 1,460 | 490 ms | 141.9 MB |
| widebvh, watertight: false | **800** | **421** | **1,586** | 490 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 361 | 152 | 514 | 1,102 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 441 | 180 | 859 | 1,860 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 356 | 150 | 504 | 984 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 500 | 201 | 693 | 957 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 606 | 203 | 750 | 1,544 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 452 | 185 | 874 | 1,700 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 425 | 132 | 608 | 2,729 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 580 | 226 | 4,042 | 204 ms | 60.3 MB |
| widebvh, watertight: false | **596** | **255** | **4,234** | 204 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 291 | 57 | 635 | 542 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 397 | 109 | 1,175 | 878 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 283 | 56 | 1,482 | 502 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 398 | 73 | 2,067 | 433 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 325 | 83 | 1,171 | 904 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 402 | 110 | 1,196 | 899 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 283 | 59 | 984 | 1,105 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 115 | 58 | 185 | 303 ms | 68.4 MB |
| widebvh, watertight: false | **127** | **65** | **201** | 303 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 45 | 26 | 71 | 447 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 73 | 15 | 77 | 714 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 48 | 28 | 69 | 453 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 62 | 36 | 89 | 387 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 71 | 16 | 71 | 632 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 75 | 15 | 78 | 660 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 81 | 37 | 115 | 1,253 ms | 96.8 MB |

### Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 88 | 38 | 124 | 36 ms | 7.7 MB |
| widebvh, watertight: false | **106** | **44** | **139** | 36 ms | 7.7 MB |
| @pmndrs/bvh, quantized folded | 33 | 14 | 44 | 56 ms | 8.8 MB |
| @pmndrs/bvh, cwbvh8 | 53 | 20 | 74 | 94 ms | 7.5 MB |
| @pmndrs/bvh, quantized (default) | 32 | 14 | 44 | 46 ms | 8.8 MB |
| @pmndrs/bvh, f32 | 40 | 17 | 53 | 53 ms | 11.2 MB |
| @pmndrs/bvh, bvh4 | 52 | 20 | 62 | 85 ms | 8.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 54 | 20 | 77 | 86 ms | 7.5 MB |
| three-mesh-bvh/webgpu | 46 | 15 | 62 | 147 ms | 10.6 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 22 | 8.9 | 44 | 64 ms | 14.8 MB |
| widebvh, watertight: false | **24** | **11** | **48** | 64 ms | 14.8 MB |
| @pmndrs/bvh, quantized folded | 11 | 4 | 17 | 105 ms | 16.8 MB |
| @pmndrs/bvh, cwbvh8 | 15 | 4.8 | 31 | 183 ms | 14.6 MB |
| @pmndrs/bvh, quantized (default) | 11 | 4 | 16 | 85 ms | 16.8 MB |
| @pmndrs/bvh, f32 | 13 | 4.7 | 19 | 86 ms | 21 MB |
| @pmndrs/bvh, bvh4 | 16 | 4.6 | 24 | 134 ms | 16 MB |
| @pmndrs/bvh, cwbvh8 folded | 16 | 5 | 32 | 159 ms | 14.6 MB |
| three-mesh-bvh/webgpu | 12 | 2.8 | 18 | 301 ms | 20.5 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 14 | 7.3 | 27 | 424 ms | 141.9 MB |
| widebvh, watertight: false | **15** | **8.3** | **30** | 424 ms | 141.9 MB |
| @pmndrs/bvh, quantized folded | 5.9 | 2.5 | 8.4 | 1,080 ms | 176.4 MB |
| @pmndrs/bvh, cwbvh8 | 8.1 | 3.2 | 15 | 1,752 ms | 131.9 MB |
| @pmndrs/bvh, quantized (default) | 6 | 2.5 | 8.9 | 942 ms | 176.4 MB |
| @pmndrs/bvh, f32 | 7.5 | 3 | 11 | 845 ms | 237.8 MB |
| @pmndrs/bvh, bvh4 | 11 | 3.6 | 13 | 1,486 ms | 166.4 MB |
| @pmndrs/bvh, cwbvh8 folded | 8.4 | 3.3 | 16 | 1,704 ms | 131.9 MB |
| three-mesh-bvh/webgpu | 8 | 2.1 | 11 | 2,653 ms | 187.9 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 11 | 4.3 | 70 | 195 ms | 60.3 MB |
| widebvh, watertight: false | **12** | **5.1** | **75** | 195 ms | 60.3 MB |
| @pmndrs/bvh, quantized folded | 4.6 | 1.1 | 9.5 | 595 ms | 76.2 MB |
| @pmndrs/bvh, cwbvh8 | 6.9 | 2.2 | 20 | 885 ms | 55.5 MB |
| @pmndrs/bvh, quantized (default) | 4.7 | 1.1 | 23 | 486 ms | 76.2 MB |
| @pmndrs/bvh, f32 | 5.9 | 1.3 | 28 | 471 ms | 104.4 MB |
| @pmndrs/bvh, bvh4 | 5.8 | 1.8 | 18 | 742 ms | 72 MB |
| @pmndrs/bvh, cwbvh8 folded | 7.5 | 2.2 | 22 | 865 ms | 55.5 MB |
| three-mesh-bvh/webgpu | 5.7 | 1 | 19 | 1,100 ms | 78.9 MB |

**Forest, instanced**, 3,007,492,528 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 2.1 | 1.1 | 3.5 | 269 ms | 68.4 MB |
| widebvh, watertight: false | **2.4** | **1.2** | **3.8** | 269 ms | 68.4 MB |
| @pmndrs/bvh, quantized folded | 0.8 | 0.4 | 1.2 | 419 ms | 75.8 MB |
| @pmndrs/bvh, cwbvh8 | 1.4 | 0.3 | 1.5 | 678 ms | 65.4 MB |
| @pmndrs/bvh, quantized (default) | 0.9 | 0.5 | 1.2 | 406 ms | 75.8 MB |
| @pmndrs/bvh, f32 | 1 | 0.5 | 1.5 | 402 ms | 94.3 MB |
| @pmndrs/bvh, bvh4 | 1.4 | 0.3 | 1.4 | 544 ms | 72.7 MB |
| @pmndrs/bvh, cwbvh8 folded | 1.5 | 0.3 | 1.6 | 689 ms | 65.4 MB |
| three-mesh-bvh/webgpu | 1.5 | 0.6 | 2 | 1,181 ms | 96.8 MB |

## Options of `buildMesh`

`optimize` and `split` spend more time on the tree to save it in the shader, see [the README](../README.md#geometry-that-stands-still).
The rays are the same as above. *Girders* is a hall of steel, 70,262 triangles, most of them long and askew: columns,
trusses and braces out of square bars.

### Options: Radeon RX 9070 XT

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 1,150 | 466 | 2,415 | 60 ms | 14.8 MB |
| widebvh, optimize | 1,459 | 550 | 2,802 | 296 ms | 14.8 MB |
| widebvh, split: 0.3 | 1,158 | 509 | 2,244 | 129 ms | 19.4 MB |
| widebvh, split: 1 | 1,171 | 507 | 2,483 | 144 ms | 30.4 MB |
| widebvh, optimize and split: 0.3 | **1,467** | **555** | **2,817** | 443 ms | 19.4 MB |

**Girders**, 70,262 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 865 | 348 | 1,368 | 27 ms | 3.9 MB |
| widebvh, optimize | 914 | 362 | 1,557 | 82 ms | 3.9 MB |
| widebvh, split: 0.3 | 1,421 | 599 | 2,725 | 48 ms | 5.1 MB |
| widebvh, split: 1 | **1,658** | **791** | **2,941** | 46 ms | 7.9 MB |
| widebvh, optimize and split: 0.3 | 1,498 | 655 | 2,930 | 126 ms | 5.1 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 733 | 380 | 1,461 | 499 ms | 141.9 MB |
| widebvh, optimize | 737 | 379 | 1,468 | 3,226 ms | 141.9 MB |
| widebvh, split: 0.3 | **773** | **408** | **1,495** | 899 ms | 185.6 MB |
| widebvh, split: 1 | 744 | **408** | 1,477 | 1,505 ms | 285.7 MB |
| widebvh, optimize and split: 0.3 | 764 | 407 | 1,485 | 4,659 ms | 185.6 MB |

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 4,875 | 2,032 | 6,311 | 38 ms | 7.7 MB |
| widebvh, optimize | 4,855 | 1,984 | **6,456** | 158 ms | 7.7 MB |
| widebvh, split: 0.3 | 4,930 | 2,042 | 6,097 | 63 ms | 10 MB |
| widebvh, split: 1 | **4,975** | **2,059** | 6,012 | 79 ms | 15.7 MB |
| widebvh, optimize and split: 0.3 | 4,892 | 2,035 | 6,173 | 210 ms | 10 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh | 576 | 226 | 4,036 | 206 ms | 60.3 MB |
| widebvh, optimize | 571 | 240 | 2,571 | 1,286 ms | 60.3 MB |
| widebvh, split: 0.3 | **752** | 300 | 3,502 | 365 ms | 78 MB |
| widebvh, split: 1 | 682 | 308 | 4,010 | 543 ms | 120.9 MB |
| widebvh, optimize and split: 0.3 | 718 | **309** | **5,009** | 1,834 ms | 78 MB |

## Trees built on the graphics card

For geometry that changes every frame, see [the README](../README.md#geometry-that-lives-on-the-graphics-card). The rays are
the same as above.

* **Build** is the time of the graphics card from the corners to the finished tree, the median of 15 builds (5 on the
  integrated card). Right before each build the card traces rays for 40 ms, so that it is awake. On the GeForce the same
  mesh was built over and over for half a second instead.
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

### Built on the card: Radeon RX 9070 XT

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 4,905 | 2,011 | 6,283 | 38 ms | 7.7 MB |
| widebvh, built on the card | **4,639** | **1,718** | **6,173** | 1.03 ms | 10.1 MB |
| @pmndrs/bvh, H-PLOC, quantized | 1,926 | 737 | 2,605 | 0.72 ms | 8.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 2,628 | 986 | 3,182 | 0.71 ms | 11.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 2,949 | 1,040 | 4,297 | 2.58 ms | 7.5 MB |
| @pmndrs/bvh, LBVH, quantized | 1,870 | 728 | 2,286 | 0.48 ms | 9 MB |
| @pmndrs/bvh, LBVH, f32 | 2,549 | 983 | 2,808 | 0.49 ms | 11.6 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 2,920 | 990 | 4,071 | 2.46 ms | 7.5 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 1,159 | 462 | 2,393 | 60 ms | 14.8 MB |
| widebvh, built on the card | **1,416** | **529** | **3,087** | 1.5 ms | 19.6 MB |
| @pmndrs/bvh, H-PLOC, quantized | 587 | 209 | 1,252 | 0.89 ms | 16.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 790 | 275 | 1,740 | 0.9 ms | 21.2 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 986 | 302 | 2,128 | 3.52 ms | 14.6 MB |
| @pmndrs/bvh, LBVH, quantized | 466 | 167 | 756 | 0.58 ms | 17.2 MB |
| @pmndrs/bvh, LBVH, f32 | 640 | 224 | 1,054 | 0.57 ms | 21.9 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 698 | 254 | 1,431 | 3.08 ms | 14.7 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 750 | 378 | 1,443 | 493 ms | 141.9 MB |
| widebvh, built on the card | **680** | **336** | **1,369** | 5.57 ms | 179 MB |
| @pmndrs/bvh, H-PLOC, quantized | 357 | 152 | 505 | 6.88 ms | 178 MB |
| @pmndrs/bvh, H-PLOC, f32 | 495 | 202 | 687 | 6.9 ms | 241 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 454 | 197 | 896 | 17 ms | 133.8 MB |
| @pmndrs/bvh, LBVH, quantized | 338 | 139 | 465 | 4.52 ms | 179 MB |
| @pmndrs/bvh, LBVH, f32 | 473 | 187 | 645 | 4.48 ms | 243 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 462 | 184 | 820 | 14 ms | 133 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 576 | 225 | 4,036 | 222 ms | 60.3 MB |
| widebvh, built on the card | **585** | **229** | **2,864** | 2.79 ms | 74.7 MB |
| @pmndrs/bvh, H-PLOC, quantized | 285 | 65 | 1,573 | 3.35 ms | 77.1 MB |
| @pmndrs/bvh, H-PLOC, f32 | 411 | 86 | 2,264 | 3.32 ms | 106.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 452 | 133 | 917 | 8.3 ms | 56.1 MB |
| @pmndrs/bvh, LBVH, quantized | 235 | 48 | 1,285 | 2.21 ms | 76.3 MB |
| @pmndrs/bvh, LBVH, f32 | 334 | 63 | 1,827 | 2.22 ms | 104.5 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 368 | 108 | 1,168 | 6.49 ms | 56.3 MB |

### Built on the card: Radeon Graphics of a Ryzen 7 9800X3D (RDNA 2, 2 compute units)

**Dragon with cloth**, 134,995 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 91 | 37 | 126 | 36 ms | 7.7 MB |
| widebvh, built on the card | **85** | **32** | **116** | 9.38 ms | 10.1 MB |
| @pmndrs/bvh, H-PLOC, quantized | 32 | 12 | 43 | 10 ms | 8.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 36 | 15 | 52 | 10 ms | 11.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 54 | 19 | 76 | 23 ms | 7.5 MB |
| @pmndrs/bvh, LBVH, quantized | 30 | 12 | 41 | 7.69 ms | 9 MB |
| @pmndrs/bvh, LBVH, f32 | 36 | 15 | 48 | 7.67 ms | 11.6 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 53 | 18 | 74 | 21 ms | 7.5 MB |

**Sponza**, 262,267 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 22 | 8.9 | 45 | 59 ms | 14.8 MB |
| widebvh, built on the card | **27** | **9.9** | **58** | 16 ms | 19.6 MB |
| @pmndrs/bvh, H-PLOC, quantized | 10 | 3.6 | 21 | 18 ms | 16.9 MB |
| @pmndrs/bvh, H-PLOC, f32 | 12 | 4.2 | 26 | 18 ms | 21.2 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 18 | 5.5 | 38 | 41 ms | 14.6 MB |
| @pmndrs/bvh, LBVH, quantized | 7.9 | 2.9 | 13 | 13 ms | 17.2 MB |
| @pmndrs/bvh, LBVH, f32 | 9.6 | 3.4 | 16 | 13 ms | 21.9 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 13 | 4.6 | 26 | 38 ms | 14.7 MB |

**Wood**, 2,397,200 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 14 | 7.4 | 28 | 439 ms | 141.9 MB |
| widebvh, built on the card | **13** | **6.6** | **26** | 161 ms | 179 MB |
| @pmndrs/bvh, H-PLOC, quantized | 6.1 | 2.5 | 8.9 | 194 ms | 178 MB |
| @pmndrs/bvh, H-PLOC, f32 | 7.5 | 3.1 | 11 | 194 ms | 241 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 8.5 | 3.5 | 16 | 471 ms | 133.8 MB |
| @pmndrs/bvh, LBVH, quantized | 5.7 | 2.2 | 8 | 136 ms | 179 MB |
| @pmndrs/bvh, LBVH, f32 | 7.2 | 2.8 | 10 | 136 ms | 243 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 8.9 | 3.3 | 15 | 434 ms | 133 MB |

**Random triangles**, 1,000,000 triangles

| Million rays per second | Camera | Bounce | Shadow | Build | Memory |
|---|--:|--:|--:|--:|--:|
| widebvh, built on the processor | 11 | 4.3 | 73 | 197 ms | 60.3 MB |
| widebvh, built on the card | **11** | **4.4** | **56** | 74 ms | 74.7 MB |
| @pmndrs/bvh, H-PLOC, quantized | 4.8 | 1.2 | 26 | 95 ms | 77.1 MB |
| @pmndrs/bvh, H-PLOC, f32 | 6.1 | 1.4 | 32 | 94 ms | 106.3 MB |
| @pmndrs/bvh, H-PLOC, cwbvh8 folded | 8.9 | 2.7 | 17 | 207 ms | 56.1 MB |
| @pmndrs/bvh, LBVH, quantized | 4 | 0.9 | 21 | 65 ms | 76.3 MB |
| @pmndrs/bvh, LBVH, f32 | 5.1 | 1.1 | 26 | 64 ms | 104.5 MB |
| @pmndrs/bvh, LBVH, cwbvh8 folded | 7.2 | 2.2 | 22 | 165 ms | 56.3 MB |

## Run it yourself

```sh
cd bench
npm install --ignore-scripts --legacy-peer-deps
cd ..
npm start
```

Then open <http://localhost:8080/bench/>. Query parameters: `scenes=sponza,dragon,wood,soup,forest,girders`, `rounds=25`,
`trees=1` for the options of `buildMesh`, `built=gpu` for the trees built on the graphics card (every scene but the
forest), `parts=16` to hand over the rays in
portions. Small cards need that for the forest, otherwise Windows ends the program because it keeps the card busy for too
long. `node bench/run.mjs "scenes=sponza&rounds=9"` does the same in an invisible
Chrome and prints the numbers.

Dragon and Sponza are loaded from the repository of the Khronos Group, everything else is computed.
