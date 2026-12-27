# Data in the buffers

You need this only if you want to write a traversal of your own, build trees somewhere else, or read hits yourself.
All values are 32-bit words, little endian, in the order the shader reads them.

## Nodes

A node has 20 words (80 bytes) and up to eight children in *slots*. Child boxes are stored with 8 bits per side in a
grid that is laid over the box of the node, as described by Ylitie, Karras and Laine in *Efficient Incoherent Ray
Traversal on GPUs Through Compressed Wide BVHs* (HPG 2017).

| Word | Content |
|---|---|
| 0 to 2 | Origin of the grid, `f32` |
| 3 | Bytes 0 to 2: exponents of the grid step for x, y, z, signed. Byte 3: bit `s` is set if slot `s` holds an inner node |
| 4 | Lower 29 bits: number of the first inner child. The others follow in the order of their slots. Upper 3 bits: `7 ^ s`, with `s` the slot of the largest inner child |
| 5 | Number of the first primitive. The primitives of all leaves of this node follow each other |
| 6, 7 | One info byte per slot |
| 8, 9 | Lowest x of each slot, one byte |
| 10, 11 | Lowest y |
| 12, 13 | Lowest z |
| 14, 15 | Highest x |
| 16, 17 | Highest y |
| 18, 19 | Highest z |

A side lies at `origin + byte * 2^exponent`. Boxes are always rounded outwards.

Info byte of a slot:

* `0`: empty.
* Inner node: `001` in the upper three bits, `24 + slot` in the lower five.
* Leaf: the upper three bits hold one bit for each of up to three primitives (`001`, `011`, `111`), the lower five the
  position of the first one, counted from word 5 of the node.

The slots are not arbitrary. A child on the side of high x, y and z sits in slot 7, one on the side of low x, y and z in
slot 0; bit 2 of the slot stands for x, bit 1 for y, bit 0 for z. With `o = 7 - (4 if the ray runs towards lower x) -
(2 for lower y) - (1 for lower z)` a ray meets the children roughly from near to far in descending order of `slot ^ o`.
That is why no distances have to be sorted.

A ray that only wants to know whether anything is in the way gains little from near ones first. It looks for *any* hit,
and that is most likely in the largest child. `bvhAny` therefore uses the upper 3 bits of word 4 in place of `o`: then
the largest child comes first, and those beside it next. In a heap of random triangles that takes a third of the visits.
A traversal of your own must at least mask these bits, `word4 & 0x1fffffff`.

Trees from the graphics card look the same. Their nodes stand level by level, and there is room for more of them than are
used: a third of `maxTriangles`, plus one.

Children always stand behind their parents. Going through the nodes backwards therefore visits all children before
their parent, which is how `refitMesh` works.

## Triangles

Twelve words (48 bytes) in the order of the tree: first corner and the number of the triangle, second corner and 0,
third corner and 0. A leaf never reads anything but these.

In trees built with `split` a triangle may stand here several times, always whole and with the same number. The leaves
then have boxes around parts of it.

## Instances

With `maxInstances` the buffer of the nodes starts with the tree over the instances, and the meshes follow. An instance
takes the place of a node:

| Word | Content |
|---|---|
| 0 | `0x7fc0b7b7`, not a number, so it cannot be the origin of a node |
| 1 | Root node of the mesh |
| 2 | `id` |
| 3 | `mask` |
| 4 to 15 | World to mesh, three rows of four |
| 16 to 19 | Free |

`hit.instancePlace` is the position of word 0 divided by four, so `bvhNodes[hit.instancePlace + 1u]` is the first row
of the matrix.
