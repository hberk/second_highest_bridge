// The robots at phone speed: bench-core's boards in headless Chromium, its
// CPU slowed by Chrome's own throttling (the DevTools "4x slowdown" is a
// mid-range phone against a laptop). Needs Playwright (preinstalled in the
// cloud sessions; elsewhere `npx playwright install chromium`).
//   node bench-phone.mjs [boards=100] [slowdown=4]
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const boards = Number(process.argv[2] ?? 100);
const slowdown = Number(process.argv[3] ?? 4);
const bundle = await build({
  entryPoints: ['src/bench-browser.ts'], bundle: true, write: false, format: 'iife',
  platform: 'browser', target: 'es2022', tsconfig: 'tsconfig.json',
});
const wasm = [...readFileSync(new URL('../frontend/src/lib/dd/solver.wasm', import.meta.url))];
const browser = await chromium.launch();
const page = await browser.newPage();
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
await page.addScriptTag({ content: bundle.outputFiles[0].text });
console.log(`${boards} robot boards, Chromium ${browser.version()}, CPU ${slowdown}x slower, WebAssembly sampled solver`);
for (const line of await page.evaluate(([n, w]) => window.runBench(n, w), [boards, wasm])) console.log(line);
await browser.close();
