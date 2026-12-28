// The first load on a mid-range phone (REQUIREMENTS U13): dist/ served
// gzipped on a local port, opened in headless Chromium on DevTools' "Fast 3G"
// (562.5 ms a round trip, 180 KB/s down) with the CPU 4x slower, a fresh
// browser each run. Times from the address to Home, and from tapping Play to
// a hand on the screen. Needs `npm run build` first, and Playwright
// (preinstalled in the cloud sessions; elsewhere `npx playwright install chromium`).
//   npm run load [-- runs=5]
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const runs = Number(process.argv[2] ?? 5);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
if (!existsSync(join(dist, 'index.html'))) throw new Error('no dist/: run `npm run build` first');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = join(dist, path);
  if (!file.startsWith(dist) || !existsSync(file)) { res.writeHead(404); res.end(); return; }
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  const body = readFileSync(file);
  const zip = /text|javascript|wasm|svg|manifest/.test(type);
  res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store', ...(zip ? { 'content-encoding': 'gzip' } : {}) });
  res.end(zip ? gzipSync(body, { level: 9 }) : body);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
const url = `http://127.0.0.1:${server.address().port}/`;

const browser = await chromium.launch();
const rows = [];
for (let i = 0; i < runs; i++) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 562.5, downloadThroughput: 180_000, uploadThroughput: 84_375 });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  let bytes = 0;
  cdp.on('Network.loadingFinished', (e) => { bytes += e.encodedDataLength; });
  const t0 = Date.now();
  await page.goto(url, { waitUntil: 'commit' });
  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.waitFor({ timeout: 120_000 });
  const home = Date.now() - t0;
  const kb = Math.round(bytes / 1024);
  const t1 = Date.now();
  await play.click();
  await page.locator('.fan .fcard').nth(12).waitFor({ timeout: 120_000 });
  rows.push({ home, hand: Date.now() - t1, kb });
  await context.close();
}
await browser.close();
server.close();

const median = (k) => rows.map((r) => r[k]).sort((a, b) => a - b)[Math.floor(rows.length / 2)];
console.log(`Cold load, ${runs} runs, Chromium, Fast 3G, CPU 4x slower (target: a hand under 3 s)`);
for (const r of rows) console.log(`  Home ${r.home} ms (${r.kb} KB), Play to hand ${r.hand} ms, total ${r.home + r.hand} ms`);
console.log(`median: Home ${median('home')} ms, Play to hand ${median('hand')} ms, total ${median('home') + median('hand')} ms`);
