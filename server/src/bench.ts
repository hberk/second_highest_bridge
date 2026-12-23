// The robots' cost at a table, measured where the server runs: seeded boards
// with four robots, each decision timed alone, the search memory cleared as
// each board ends (as the server does), and the heap after a forced GC.
//   npm run bench                  # 200 boards, the WebAssembly solver (as deployed)
//   node --expose-gc dist/bench.js 50
//   node --expose-gc dist/bench.js 200 --belt    # Buy it or belt it's robots
//   node --expose-gc dist/bench.js 200 --belted  # Second highest, belted's
//   node --expose-gc dist/bench.js 200 --bit     # the engine's own bit search instead
//   node dist/bench.js 200 --record=decisions.txt  # each sampled decision, for
//     research/solver-rs's sampled_bench (positions searched, no clock noise)
//   node dist/bench.js 200 --set=SAMPLED_SEARCH_CARDS=8  # a switch of engine/ai.ts at
//     another value (other cards, so another hash); more with commas
// The sampled search runs on the WebAssembly solver, as on the Cloudflare
// tables and in the page; the Node server (main.ts) keeps the bit search,
// which plays the same cards, slower. At phone speed: bench-phone.mjs.
import { readFileSync, writeFileSync } from 'node:fs';
import { BELT, BELTED, GAME_CHIPS } from '../../frontend/src/lib/engine/rulesets';
import { report, runBench, useWasm } from './bench-core';
import { applySwitches, parseSwitches } from './switches';

const args = process.argv.slice(2);
const boards = Number(args.find((a) => /^\d+$/.test(a)) ?? 200);
const wasm = !args.includes('--bit');
const game = args.includes('--belted') ? BELTED : args.includes('--belt') ? BELT : null;
const recordTo = args.find((a) => a.startsWith('--record='))?.slice('--record='.length);
const set = args.find((a) => a.startsWith('--set='))?.slice('--set='.length) ?? '';
applySwitches(parseSwitches(set));
const recorded: string[] = [];
if (wasm) {
  await useWasm(readFileSync(new URL('../../frontend/src/lib/dd/solver.wasm', import.meta.url)),
    recordTo ? (line) => { recorded.push(line); } : undefined);
}
const gc = (globalThis as { gc?: () => void }).gc;
const heap: [number, number][] = [];
const result = runBench(boards, game, (n) => {
  if (gc && [1, 10, 25, 50, 100, 150, 200].includes(n)) {
    gc();
    heap.push([n, Math.round(process.memoryUsage().heapUsed / 1e5) / 10]);
  }
});
console.log(`${boards} ${game ? `${GAME_CHIPS[game]} ` : ''}robot boards, node ${process.version}, ${wasm ? 'WebAssembly' : 'bit search'} sampled solver${set && `, ${set}`}`);
for (const line of report(result)) console.log(line);
if (heap.length) console.log('retained heap MB by boards:', heap.map(([n, mb]) => `${n}: ${mb}`).join(', '));
else console.log('(run with node --expose-gc for the heap)');
if (recordTo) writeFileSync(recordTo, recorded.join('\n') + '\n');
