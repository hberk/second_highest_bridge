// The robot benchmark in a browser page, for bench-phone.mjs: the same boards
// as bench.ts, timed in Chromium with its CPU slowed to a phone's.
import type { Ruleset } from '../../frontend/src/lib/engine/rulesets';
import { report, runBench, useWasm } from './bench-core';

declare global {
  interface Window { runBench(boards: number, wasm: number[], game: Ruleset | null): Promise<string[]> }
}

window.runBench = async (boards, wasm, game) => {
  await useWasm(new Uint8Array(wasm));
  return report(runBench(boards, game));
};
