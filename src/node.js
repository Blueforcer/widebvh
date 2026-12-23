import { Worker } from 'node:worker_threads';
import { workerSource } from './parallel.js';

const ADAPTER = "const { parentPort } = require('node:worker_threads'); globalThis.self = { postMessage: (m, t) => parentPort.postMessage(m, t) }; parentPort.on('message', data => self.onmessage({ data }));";

/** For `buildBVH(..., { createWorker: createNodeWorker })`: a thread of Node that behaves like a Worker of the browser. */
export function createNodeWorker() {
  // Without the options of the process, one like --input-type=module would keep the text from running
  const thread = new Worker(ADAPTER + workerSource(), { eval: true, execArgv: [] }), worker = { onmessage: null, onerror: null, postMessage: (m, t) => thread.postMessage(m, t), terminate: () => thread.terminate() };
  thread.on('message', data => worker.onmessage?.({ data })); thread.on('error', e => worker.onerror?.({ message: e.message })); return worker;
}
