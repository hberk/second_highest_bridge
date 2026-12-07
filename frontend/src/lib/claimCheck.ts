// The claim check from the page: in a worker where there is one, else (or if
// the worker can't load, say after a deploy) on the page itself.
import { checkClaim, type ClaimPosition, type ClaimVerdict } from './claim';
import workerUrl from './claimWorker.ts?worker&url';

export function runClaimCheck(pos: ClaimPosition, tricks: number): { result: Promise<ClaimVerdict>; cancel: () => void } {
  if (typeof Worker === 'undefined') return { result: Promise.resolve(checkClaim(pos, tricks)), cancel: () => {} };
  let worker: Worker | null = null;
  const result = new Promise<ClaimVerdict>((resolve, reject) => {
    const onPage = () => {
      worker?.terminate();
      worker = null;
      try { resolve(checkClaim(pos, tricks)); } catch (e) { reject(e); }
    };
    try {
      worker = new Worker(workerUrl, { type: 'module' });
    } catch {
      onPage();
      return;
    }
    worker.onmessage = (e: MessageEvent<{ verdict?: ClaimVerdict; error?: string }>) => {
      worker?.terminate();
      worker = null;
      if (e.data.verdict) resolve(e.data.verdict); else reject(new Error(e.data.error));
    };
    worker.onerror = (e) => { e.preventDefault(); onPage(); };
    worker.postMessage({ pos, tricks });
  });
  return {
    result,
    // A cancelled check never settles: the page has moved on.
    cancel: () => { worker?.terminate(); worker = null; },
  };
}
