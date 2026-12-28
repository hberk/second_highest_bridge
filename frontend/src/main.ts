import { mount } from 'svelte';
import './styles/table.css';
import './styles/app-shell.css';
import './styles/mobile.css';
import './styles/felt.css';
import App from './App.svelte';
import { installWasmSampledSolver } from './lib/dd/sampled';
import solverUrl from './lib/dd/solver.wasm?url';
import { loadDeals } from './lib/dealLibraries.svelte';
import { savedChallengeGames } from './lib/game.svelte';
import { browserStorage } from './lib/saves';

// The robots' sampled search (engine/ai.ts) runs on WebAssembly once it loads.
installWasmSampledSolver(solverUrl).catch(() => {});

// The deal libraries load when their screen opens (REQUIREMENTS E2), except
// those your saved challenge boards need to be read back: nothing, for a new
// visitor. A failed download starts the app anyway.
await Promise.all(savedChallengeGames(browserStorage()).map((g) => loadDeals('challenge', g).catch(() => {})));

export default mount(App, { target: document.getElementById('app')! });
