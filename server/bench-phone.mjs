// The robots at phone speed: bench-core's boards in headless Chromium, its
// CPU slowed by Chrome's own throttling (the DevTools "4x slowdown" is a
// mid-range phone against a laptop). Needs Playwright (preinstalled in the
// cloud sessions; elsewhere `npx playwright install chromium`).
//   node bench-phone.mjs [boards=100] [slowdown=4] [--belt | --belted]
//     [--set=SAMPLED_SEARCH_CARDS=8]   # switches of engine/ai.ts at other values
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { settableSwitches } from './switches.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');

const args = process.argv.slice(2);
const [game, title] = args.includes('--belted') ? ['second_highest_belt', 'Belted ']
  : args.includes('--belt') ? ['belt', 'Belt '] : [null, ''];
const [boards = 100, slowdown = 4] = args.filter((a) => !a.startsWith('--')).map(Number);
const set = args.find((a) => a.startsWith('--set='))?.slice('--set='.length) ?? '';
const bundle = await build({
  entryPoints: ['src/bench-browser.ts'], bundle: true, write: false, format: 'iife',
  platform: 'browser', target: 'es2022', tsconfig: 'tsconfig.json', plugins: [settableSwitches],
});
const wasm = [...readFileSync(new URL('../frontend/src/lib/dd/solver.wasm', import.meta.url))];
const browser = await chromium.launch();
const page = await browser.newPage();
const cdp = await page.context().newCDPSession(page);
await cdp.send('Emulation.setCPUThrottlingRate', { rate: slowdown });
await page.addScriptTag({ content: bundle.outputFiles[0].text });
console.log(`${boards} ${title}robot boards, Chromium ${browser.version()}, CPU ${slowdown}x slower, WebAssembly sampled solver${set && `, ${set}`}`);
for (const line of await page.evaluate(([n, w, g, s]) => window.runBench(n, w, g, s), [boards, wasm, game, set])) console.log(line);
await browser.close();
