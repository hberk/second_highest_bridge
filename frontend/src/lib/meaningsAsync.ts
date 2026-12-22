// The bidding box's call meanings without freezing the page: worked out in a
// worker (meaningsWorker.ts) where there is one, else (or if the worker can't
// load, say after a deploy) on the page, a moment after the pad appears. The
// worker's sample goes into the page's memo, so the robots' reading of your
// call (`callMeaning`) and the training recap find it there too.
import { AuctionState } from './engine/auction';
import { OWN_SYSTEM } from './engine/belt';
import { BELT } from './engine/rulesets';
import { callMeanings, rememberSample, sampledAlready, type SampleData } from './meanings';
import type { MeaningsRequest } from './meaningsWorker';
import workerUrl from './meaningsWorker.ts?worker&url';

/** One worker for the page, kept: asking it costs nothing once loaded. Null
 *  once it has failed, and every later ask is answered on the page. */
let worker: Worker | null | undefined;
let nextId = 1;
const waiting = new Map<number, { auction: AuctionState; resolve: (m: Map<string, string>) => void }>();

function onPage(auction: AuctionState): Promise<Map<string, string>> {
  // A moment after the pad appears, as before the worker: the pad draws first.
  return new Promise((resolve) => setTimeout(() => resolve(callMeanings(auction)), 60));
}

function giveUp(): void {
  worker?.terminate();
  worker = null;
  for (const { auction, resolve } of waiting.values()) void onPage(auction).then(resolve);
  waiting.clear();
}

function start(): Worker | null {
  if (worker !== undefined) return worker;
  if (typeof Worker === 'undefined') return (worker = null);
  try {
    worker = new Worker(workerUrl, { type: 'module' });
  } catch {
    return (worker = null);
  }
  worker.onmessage = (e: MessageEvent<{ ready?: true; id?: number; sample?: SampleData; error?: string }>) => {
    if (e.data.id === undefined) return;
    const ask = waiting.get(e.data.id);
    if (!ask) return;
    waiting.delete(e.data.id);
    if (e.data.sample) {
      rememberSample(ask.auction, e.data.sample);
      ask.resolve(callMeanings(ask.auction));
    } else {
      void onPage(ask.auction).then(ask.resolve);
    }
  };
  worker.onerror = (e) => { e.preventDefault(); giveUp(); };
  return worker;
}

/** What every call would mean here (`callMeanings`), without blocking the page. */
export function meaningsFor(live: AuctionState): Promise<Map<string, string>> {
  // A private copy, as it stands now: the pad's auction may be reactive, and
  // moves on while the worker samples.
  const auction = new AuctionState(live.dealer, live.vulnerability, live.ruleset);
  for (const [p, c] of live.calls) auction.applyCall(p, c);
  // Belt's own system reads its tables, no sampling: nothing to send away.
  if ((OWN_SYSTEM && auction.ruleset === BELT) || sampledAlready(auction)) return Promise.resolve(callMeanings(auction));
  const w = start();
  if (!w) return onPage(auction);
  const id = nextId++;
  const ask: MeaningsRequest = {
    id,
    dealer: auction.dealer,
    vulnerability: auction.vulnerability,
    ruleset: auction.ruleset,
    calls: auction.calls.map(([p, c]) => [p, c]),
  };
  return new Promise((resolve) => {
    waiting.set(id, { auction, resolve });
    w.postMessage(ask);
  });
}
