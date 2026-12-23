// The robots' cost at a table, measured where the server runs: seeded boards
// with four robots, each decision timed alone, the search memory cleared as
// each board ends (as the server does), and the heap after a forced GC.
//   npm run bench                  # 200 boards, the WebAssembly solver (as deployed)
//   node --expose-gc dist/bench.js 50
//   node --expose-gc dist/bench.js 200 --bit   # the engine's own bit search instead
// The sampled search runs on the WebAssembly solver, as on the Cloudflare
// tables and in the page; the Node server (main.ts) keeps the bit search,
// which plays the same cards, slower. At phone speed: bench-phone.mjs.
import { readFileSync } from 'node:fs';
import { report, runBench, useWasm } from './bench-core';

const args = process.argv.slice(2);
const boards = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
const wasm = !args.includes('--bit');
if (wasm) await useWasm(readFileSync(new URL('../../frontend/src/lib/dd/solver.wasm', import.meta.url)));
const gc = (globalThis as { gc?: () => void }).gc;
const heap: [number, number][] = [];
const result = runBench(boards, (n) => {
  if (gc && [1, 10, 25, 50, 100, 150, 200].includes(n)) {
    gc();
    heap.push([n, Math.round(process.memoryUsage().heapUsed / 1e5) / 10]);
  }
});
console.log(`${boards} robot boards, node ${process.version}, ${wasm ? 'WebAssembly' : 'bit search'} sampled solver`);
for (const line of report(result)) console.log(line);
if (heap.length) console.log('retained heap MB by boards:', heap.map(([n, mb]) => `${n}: ${mb}`).join(', '));
else console.log('(run with node --expose-gc for the heap)');
