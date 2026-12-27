/** Opens a page of this repository in a Chrome of its own without a window and returns `window.result`. */
import { spawn } from 'node:child_process'; import fs from 'node:fs'; import http from 'node:http'; import os from 'node:os'; import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..'), wait = ms => new Promise(r => setTimeout(r, ms)), types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const places = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'];
export const chrome = places.find(p => p && fs.existsSync(p));

export function serve(port = 0) {
  const server = http.createServer((q, a) => { const f = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname).replace(/\/$/, '/index.html')); if (!f.startsWith(root + path.sep) || !fs.statSync(f, { throwIfNoEntry: false })?.isFile()) { a.writeHead(404); return a.end(); } a.writeHead(200, { 'content-type': types[path.extname(f)] ?? 'application/octet-stream', 'cache-control': 'no-store' }); fs.createReadStream(f).pipe(a); });
  return new Promise(r => server.listen(port, '127.0.0.1', () => r(server)));
}

/** `software: true` uses the processor (SwiftShader), for machines without a graphics card. `screenshot`: file to write. */
export async function open(page, { software = !!process.env.CI, timeout = 120000, width = 1280, height = 720, screenshot, log, flags: more = [] } = {}) {
  if (!chrome) throw new Error('Chrome not found, set CHROME_PATH');
  const server = await serve(), profile = fs.mkdtempSync(path.join(os.tmpdir(), 'widebvh-')), flags = ['--headless=new', '--remote-debugging-port=0', '--user-data-dir=' + profile, '--no-first-run', '--no-default-browser-check', `--window-size=${width},${height}`, '--hide-scrollbars', '--force-device-scale-factor=1', '--enable-unsafe-webgpu', '--ignore-gpu-blocklist', '--enable-dawn-features=allow_unsafe_apis', '--disable-dawn-features=timestamp_quantization', ...(process.platform === 'linux' ? ['--no-sandbox', '--enable-features=Vulkan'] : []), ...(software ? ['--use-webgpu-adapter=swiftshader', '--enable-unsafe-swiftshader'] : []), ...more, 'about:blank'], browser = spawn(chrome, flags, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  try {
    const address = await new Promise((yes, no) => { let text = ''; browser.stderr.on('data', d => { text += d; const m = /DevTools listening on ws:\/\/([^/]+)/.exec(text); if (m) yes(m[1]); }); browser.on('exit', c => no(new Error(`Chrome ended with ${c}\n${text}`))); setTimeout(() => no(new Error('Chrome does not answer\n' + text)), 30000).unref(); });
    let tab; for (let i = 0; i < 50 && !tab; i++) { tab = (await (await fetch(`http://${address}/json`)).json()).find(t => t.type === 'page'); if (!tab) await wait(100); }
    const socket = new WebSocket(tab.webSocketDebuggerUrl), open = new Map(), errors = []; let id = 0; await new Promise((yes, no) => { socket.onopen = yes; socket.onerror = no; });
    socket.onmessage = e => { const m = JSON.parse(e.data); if (m.id) { open.get(m.id)?.(m.result ?? m); open.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text); else if (m.method === 'Runtime.consoleAPICalled') { const t = m.params.args.map(a => a.value ?? a.description).join(' '); if (m.params.type === 'error') errors.push(t); log?.(t); } };
    const call = (method, params = {}) => new Promise(r => { open.set(++id, r); socket.send(JSON.stringify({ id, method, params })); });
    await call('Runtime.enable'); await call('Page.enable'); await call('Page.navigate', { url: `http://127.0.0.1:${server.address().port}/${page}` });
    for (const end = Date.now() + timeout; Date.now() < end;) {
      await wait(200); const r = (await call('Runtime.evaluate', { expression: 'window.result && JSON.stringify(window.result)', returnByValue: true })).result?.value;
      if (r) { if (screenshot) { const s = await call('Page.captureScreenshot', { format: screenshot.endsWith('.png') ? 'png' : 'jpeg', ...(screenshot.endsWith('.png') ? {} : { quality: 90 }) }); fs.writeFileSync(screenshot, Buffer.from(s.data, 'base64')); } return JSON.parse(r); }
      if (errors.length) throw new Error(errors.join('\n'));
    }
    throw new Error(`${page}: no result within ${timeout / 1000} s`);
  } finally { browser.kill(); server.close(); server.closeAllConnections(); await wait(300); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch { } }
}
