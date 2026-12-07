// Runs the claim check (claim.ts) off the page's thread, so the table stays
// live while it searches. One message in, {pos, tricks}; one out, {verdict}.
import { checkClaim, type ClaimPosition } from './claim';

self.onmessage = (e: MessageEvent<{ pos: ClaimPosition; tricks: number }>) => {
  try {
    self.postMessage({ verdict: checkClaim(e.data.pos, e.data.tricks) });
  } catch (err) {
    self.postMessage({ error: (err as Error).message });
  }
};
