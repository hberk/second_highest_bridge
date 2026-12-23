// Works out the bidding box's call meanings (meanings.ts) off the page's
// thread: 4,000 robot calls take a second or more on a slow phone, which froze
// the page when the pad opened. One message in, an auction as plain data; one
// out, its sample, which the page keeps in its memo (`rememberSample`).
import { AuctionState } from './engine/auction';
import type { Seat, Vulnerability } from './engine/card';
import { sampleData } from './meanings';

export interface MeaningsRequest {
  id: number;
  dealer: Seat;
  vulnerability: Vulnerability;
  ruleset: string;
  calls: [Seat, string][];
}

self.postMessage({ ready: true });

self.onmessage = (e: MessageEvent<MeaningsRequest>) => {
  const { id, dealer, vulnerability, ruleset, calls } = e.data;
  try {
    const auction = new AuctionState(dealer, vulnerability, ruleset);
    for (const [p, c] of calls) auction.applyCall(p, c);
    self.postMessage({ id, sample: sampleData(auction) });
  } catch (err) {
    self.postMessage({ id, error: (err as Error).message });
  }
};
