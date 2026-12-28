// What the browser is missing (REQUIREMENTS U12, docs/FRONTEND.md "Supported
// browsers"). The game plays without either; Home says what is lost.
import { browserStorage } from './saves';

/** WebAssembly, which the robots' fast search and History's double dummy
 *  use. Off in iPhone Lockdown Mode. */
export function hasWebAssembly(): boolean {
  return typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function';
}

/** Storage that keeps what's written: off in Safari with cookies blocked
 *  (reading it throws), or full. */
export function storageWorks(storage: Storage | null = browserStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem('shb-probe', '1');
    storage.removeItem('shb-probe');
    return true;
  } catch {
    return false;
  }
}

export const NO_WASM_REPLAY = 'Double dummy needs WebAssembly, which is off in this browser.';
export const NO_WASM_TABLE = 'Tricks and par need WebAssembly, which is off in this browser.';
