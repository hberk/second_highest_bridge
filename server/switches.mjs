// An esbuild plugin for the measuring bundles only (the bench and card-play):
// every switch of the robots (`export const NAME` in engine/ai.ts) can be set
// while they run, as the Python tools set `ai.NAME`. The app, the server and
// the Cloudflare Worker are never built with it.
import { readFile } from 'node:fs/promises';

const SWITCH = /^export (?:const|let) ([A-Z][A-Z0-9_]*)\b/gm;

export const settableSwitches = {
  name: 'settable-switches',
  setup(build) {
    build.onLoad({ filter: /[\\/]engine[\\/]ai\.ts$/ }, async ({ path }) => {
      const source = await readFile(path, 'utf8');
      const names = [...source.matchAll(SWITCH)].map((m) => m[1]);
      const table = names.map((n) => `  ${n}: { get: () => ${n}, set: (v: never) => { ${n} = v; } },`);
      return {
        contents: `${source.replace(/^export const (?=[A-Z][A-Z0-9_]*\b)/gm, 'export let ')}
(globalThis as { robotSwitches?: unknown }).robotSwitches = {\n${table.join('\n')}\n};\n`,
        loader: 'ts',
      };
    });
  },
};
