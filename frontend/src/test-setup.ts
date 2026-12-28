// Every test file plays with the WebAssembly solver behind the robots'
// sampled search, as the page and the Cloudflare tables do (dd/sampled.ts).
// The engine's bit search gives the same values, about six times slower.
// Every game's deal libraries, as the Worker has them; the app loads each
// only when its screen opens (dealLibraries.svelte.ts).
import './lib/allDeals';
import { setSampledSolver } from './lib/engine/ai';
import { wasmSampledSolver } from './lib/dd/sampled';
import { DdSolver } from './lib/dd/solver';
import wasmData from './lib/dd/solver.wasm?inline';

setSampledSolver(wasmSampledSolver(await DdSolver.fromBytes(await (await fetch(wasmData)).arrayBuffer())));
