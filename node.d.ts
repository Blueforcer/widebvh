import type { WorkerLike } from './index.js';
/** A thread of Node for `buildMesh(geometry, { createWorker: createNodeWorker })`. */
export function createNodeWorker(): WorkerLike;
