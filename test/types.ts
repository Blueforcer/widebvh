import { buildMesh, BvhScene, refitMesh, nearestPoint, raycast, requiredLimits, type BvhMesh, type Nearest } from '../index.js';
const now: BvhMesh = buildMesh({ positions: new Float32Array(9) }, { workers: 0 });
const later: Promise<BvhMesh> = buildMesh({ positions: [0, 0, 0], indices: new Uint16Array(3) });
export async function f(a: GPUAdapter) { const d = await a.requestDevice({ requiredLimits: { ...requiredLimits(a) } }), s = new BvhScene(d, { meshes: [now, await later], maxInstances: 4 }); s.setInstances([{ mesh: 0, matrix: new Float32Array(16) }]); s.wgsl({ watertight: false }); refitMesh(now, { positions: [] }); return raycast(now, [0, 0, 0], new Float32Array(3))?.t; }
export const near: Nearest | null = nearestPoint(now, [0, 0, 0], 2), far: number | undefined = nearestPoint(now, new Float32Array(3))?.distance;
