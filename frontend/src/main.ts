import { mount } from 'svelte';
import './styles/table.css';
import './styles/app-shell.css';
import './styles/mobile.css';
import './styles/felt.css';
import App from './App.svelte';
import { installWasmSampledSolver } from './lib/dd/sampled';
import solverUrl from './lib/dd/solver.wasm?url';

// The robots' sampled search (engine/ai.ts) runs on WebAssembly once it loads.
installWasmSampledSolver(solverUrl).catch(() => {});

export default mount(App, { target: document.getElementById('app')! });
