/** Triangles as three.js and glTF store them. */
export interface Geometry {
  /** Corner coordinates. */
  positions: ArrayLike<number>;
  /** Three corners per triangle. Without it every three corners in a row are one triangle. */
  indices?: ArrayLike<number> | null;
  /** Numbers from one corner to the next, for interleaved data. Default 3. */
  stride?: number;
  /** Place of the first coordinate. Default 0. */
  offset?: number;
}

export interface BuildOptions {
  /** Price of testing one primitive, in visits of a node. Default 0.5, right for triangles. */
  primitiveCost?: number;
  /**
   * 0 builds at once and returns the result, any other number uses that many workers and returns a promise.
   * Without it the library decides: workers from 60,000 primitives on, four at first, at most twelve.
   */
  workers?: number;
  /**
   * Afterwards move badly placed nodes to where they cost least. Three to four times the build time, in one worker, since
   * that takes the whole tree in one place. Worth it for buildings and where long things lie across each other: up to a
   * fifth less time for rays. Finely meshed surfaces gain nothing. Default false.
   */
  optimize?: boolean;
  /** For Node (`createNodeWorker` of `widebvh/node`), or for pages whose security policy forbids blob workers. */
  createWorker?: () => WorkerLike;
}

export interface MeshOptions extends BuildOptions {
  /**
   * Put long thin triangles that lie askew into the tree in up to 16 pieces: about this share of entries is added, 0.3
   * makes three tenths more. Rays hit what they hit without it, only sooner: struts, cables and grass blades leave most
   * of their boxes empty. Every piece costs 48 bytes and its part of the tree. 0 to 15, default 0.
   */
  split?: number;
}

export interface WorkerLike {
  onmessage: ((event: { data: any }) => void) | null;
  onerror: ((event: any) => void) | null;
  postMessage(message: any, transfer?: any[]): void;
  terminate(): void;
}

export interface Bvh {
  /** `NODE_WORDS` words for each node, see docs/format.md. */
  nodes: Uint32Array;
  nodeCount: number;
  /** Order of the primitives in the tree: `order[place]` is the number you gave it. */
  order: Uint32Array;
  /** Entries the stack of the shader needs. */
  depth: number;
}

export interface BvhMesh extends Bvh {
  /** `TRIANGLE_WORDS` words for each triangle, in the order of the tree. */
  triangles: Uint32Array;
  /** Entries of the tree. Triangles without area are left out, so this can be less than you passed. With `split` it is more, some triangles then appear several times. */
  triangleCount: number;
  /** Lowest corner, highest corner. */
  bounds: [number, number, number, number, number, number] | number[];
}

export const NODE_WORDS: 20;
export const TRIANGLE_WORDS: 12;

/** Build a tree over triangles. */
export function buildMesh(geometry: Geometry, options: MeshOptions & { workers: 0 }): BvhMesh;
export function buildMesh(geometry: Geometry, options?: MeshOptions): Promise<BvhMesh>;

/** Build a tree over anything that has a box. `bounds` holds lowest and highest corner, six numbers per primitive. */
export function buildBVH(bounds: Float32Array, count: number | undefined, options: BuildOptions & { workers: 0 }): Bvh;
export function buildBVH(bounds: Float32Array, count?: number, options?: BuildOptions): Promise<Bvh>;

/** Move a mesh to new corners without building it again. Same triangles, same tree, new boxes. Changes `mesh` and returns it. Pieces made by `split` get the box of the whole triangle, so do without that option here. */
export function refitMesh(mesh: BvhMesh, geometry: Geometry): BvhMesh;

/** The boxes `buildMesh` builds over, and the numbers of the triangles they belong to. */
export function meshBounds(geometry: Geometry): { bounds: Float32Array; ids: Uint32Array; count: number };

export interface Hit {
  t: number;
  /** Weight of the second corner. */
  u: number;
  /** Weight of the third corner. */
  v: number;
  triangle: number;
}

/** One ray on the processor, for picking. Returns the nearest hit between `tMin` and `tMax`. */
export function raycast(mesh: BvhMesh, origin: ArrayLike<number> & Iterable<number>, direction: ArrayLike<number> & Iterable<number>, tMin?: number, tMax?: number): Hit | null;

export interface Nearest {
  distance: number;
  /** Where on the mesh. */
  point: [number, number, number] | number[];
  /** Weight of the second corner. */
  u: number;
  /** Weight of the third corner. */
  v: number;
  triangle: number;
}

/** The point of a mesh nearest to `point`, on the processor. Null if nothing is within `reach`, by default infinite. */
export function nearestPoint(mesh: BvhMesh, point: ArrayLike<number>, reach?: number): Nearest | null;

export interface TraversalOptions {
  /** Bind group and first binding. The nodes, and the triangles one after them. Default 0 and 0. */
  group?: number;
  binding?: number;
  /** Start of all names in the shader, so that several scenes fit into one. Default `bvh`: `BvhRay`, `bvhClosest`, ... */
  prefix?: string;
  /** Skip triangles rays see from this side. Counterclockwise is the front, as in WebGPU, glTF and three.js. Default `none`. */
  cull?: 'none' | 'back' | 'front';
  /** Name of a function of yours, `fn name(triangle: u32, instance: u32, u: f32, v: f32) -> bool`. False lets the ray pass, for leaves and fences. */
  accept?: string;
  /**
   * True: no ray slips between two triangles that share an edge. False: 4 to 19 % faster for bounce rays, but a few in
   * a million fall through, and many more of those aimed exactly at an edge or corner. Default true.
   */
  watertight?: boolean;
}

/** The traversal as WGSL. `BvhScene.wgsl()` fills in `instances` and `stack` for you. */
export function traversalWGSL(options?: TraversalOptions & { instances?: boolean; stack?: number }): string;

export interface Instance {
  /** Number of the mesh. */
  mesh: number;
  /** From the mesh to the world, 4 x 4, column by column as three.js, glTF and gl-matrix store it. */
  matrix: ArrayLike<number>;
  /** Comes back as `hit.instance`. Default: place in the list. */
  id?: number;
  /** Rays only see instances that share a bit with their mask. Default: all bits. */
  mask?: number;
}

/** Room for a mesh that a `BvhBuilder` fills on the graphics card. */
export interface GpuMesh {
  /** The most triangles it will ever have. */
  maxTriangles: number;
  /** Lowest corner and highest corner it will ever reach. Only needed with `maxInstances`. */
  bounds?: ArrayLike<number>;
}

/** The buffers on the graphics card. */
export class BvhScene {
  constructor(device: GPUDevice, options: { meshes: (BvhMesh | GpuMesh)[]; maxInstances?: number; label?: string });
  readonly nodes: GPUBuffer;
  readonly triangles: GPUBuffer;
  /** Entries the stack of the shader needs. */
  readonly stack: number;
  /** Place the instances. Quick enough for every frame. */
  setInstances(instances: Instance[]): void;
  /** Upload a mesh again after `refitMesh`. */
  updateMesh(index: number, mesh: BvhMesh): void;
  /** Another box for a `GpuMesh`. It counts from the next `setInstances` on. */
  setBounds(index: number, bounds: ArrayLike<number>): void;
  /** The shader text that fits these buffers. */
  wgsl(options?: TraversalOptions): string;
  layoutEntries(binding?: number, visibility?: number): GPUBindGroupLayoutEntry[];
  bindEntries(binding?: number): GPUBindGroupEntry[];
  destroy(): void;
}

/** Triangles in buffers with the usage `STORAGE`. */
export interface GeometryBuffers {
  /** Corner coordinates, 32-bit floats. */
  positions: GPUBuffer;
  /** Three corners per triangle. Without it every three corners in a row are one triangle. */
  indices?: GPUBuffer | null;
  /** Default `uint32`. */
  indexFormat?: GPUIndexFormat;
  /** Floats from one corner to the next, for interleaved data. Default 3. */
  stride?: number;
  /** Place of the first coordinate, in floats. Default 0. */
  offset?: number;
  /** How many triangles. Default: as many as the buffers hold. */
  count?: number;
}

/**
 * Builds trees on the graphics card, for geometry that changes there every frame. Holds working memory for one build at a
 * time, about 113 bytes per triangle. Any number of meshes can share it. Needs no optional features.
 */
export class BvhBuilder {
  private constructor();
  /** Compiles the shaders. `maxTriangles` is the size of the largest mesh, at most 12 million. */
  static create(device: GPUDevice, options: { maxTriangles: number }): Promise<BvhBuilder>;
  readonly maxTriangles: number;
  /** Prepare the build of mesh `index` of a scene, which has to be a `GpuMesh`. */
  prepare(scene: BvhScene, index: number, geometry: GeometryBuffers): BvhBuild;
  destroy(): void;
}

export interface BvhBuild {
  /**
   * Record the build into a compute pass, which may also move the corners before and trace rays afterwards. The pipeline
   * and bind groups 0 and 1 are others then.
   */
  encode(pass: GPUComputePassEncoder): void;
  /** Another number of triangles from the next submit on. */
  setCount(count: number): void;
  destroy(): void;
}

/** Limits to ask for when requesting the device, so that large scenes fit into one buffer. */
export function requiredLimits(adapter: GPUAdapter): { maxStorageBufferBindingSize: number; maxBufferSize: number };

/** Text of the worker, to serve it from a file of your own where blob workers are forbidden. */
export function workerSource(): string;
