/** Compiles kernel.c into src/wasm.js. Needs Zig (https://ziglang.org) as the C compiler: node native/build.mjs [path of zig] */
import { execFileSync } from 'node:child_process'; import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'; import { tmpdir } from 'node:os'; import { join } from 'node:path'; import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url)), folder = mkdtempSync(join(tmpdir(), 'widebvh-')), file = join(folder, 'kernel.wasm'), zig = process.argv[2] ?? 'zig';
try {
  execFileSync(zig, ['cc', '-target', 'wasm32-freestanding', '-mcpu=generic+simd128+bulk_memory+nontrapping_fptoint', '-O3', '-nostdlib', '-ffp-contract=off', '-Wall', '-Wextra', '-Wl,--no-entry', '-Wl,--strip-all', '-Wl,--import-memory', '-Wl,-z,stack-size=16384', '-o', file, join(here, 'kernel.c')], { stdio: 'inherit' });
  const wasm = readFileSync(file), version = execFileSync(zig, ['version'], { encoding: 'utf8' }).trim(), out = join(here, '../src/wasm.js'); new WebAssembly.Module(wasm);
  writeFileSync(out, `/** native/kernel.c, compiled by native/build.mjs with Zig ${version}. Do not edit. */\nexport const WASM = '${wasm.toString('base64')}';\n`); console.log(`${wasm.length} bytes`);
} finally { rmSync(folder, { recursive: true }); }
