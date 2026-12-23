// The robots' card play measured on the app's own engine: every board bid once
// by today's robots, then played by them and by each variant, a variant being
// some switches of engine/ai.ts set to other values. The engine is held to the
// Python line by line and plays a board about 20 times faster (0.1 s against
// 2.5), so this is research/card_play_h2h.py on fresh deals in minutes. Card
// play only: the auction is the same in all of them.
//   npm run card-play -- 2000 look:DRAW_LOOKAHEAD=true ten:SAMPLED_SEARCH_CARDS=10,SAMPLED_DEFENCE_CARDS=10
//   ... now: --base=SAMPLED_SEARCH_CARDS=8   today's code against an older value: the
//                         base plays with these switches, and "now" sets none
//   ... --seed=2          other deals (the default is seed 1)
//   ... --library         the first N challenge deals at all 16 board positions
//   ... --belted          Second highest, belted's auctions
//   ... --gross=5         each side's tricks given away from trick 5 on, every board's
//                         line solved, not only the changed ones
//   ... --workers=4 --out=rows.jsonl   one row a board, for later
// For each variant it reports the declaring side's tricks and points against
// today's robots on the same boards, and what each side's cards gave away
// double dummy: the change in tricks given away, and the first card each board
// played differently, better or worse from the same position.
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import library from '../../data/solved_deals.json';
import { clearPositionMemo, shownLengths, visibleHands } from '../../frontend/src/lib/engine/ai';
import {
  AuctionState, DEALER_ROTATION, VUL_ROTATION, clockwiseFrom, resolveTrick, type Contract, type Play,
} from '../../frontend/src/lib/engine/auction';
import { robotBidExplained, robotPlay } from '../../frontend/src/lib/engine/belt';
import {
  cardKey, deal, parseHand, removeCard, type Card, type Seat, type Side,
} from '../../frontend/src/lib/engine/card';
import { BELTED, type Ruleset } from '../../frontend/src/lib/engine/rulesets';
import { scoreContract } from '../../frontend/src/lib/engine/scoring';
import { DdSolver } from '../../frontend/src/lib/dd/solver';
import { prng } from '../../frontend/src/lib/meanings';
import { useWasm } from './bench-core';
import { applySwitches, parseSwitches } from './switches';

type Hands = Record<Seat, Card[]>;
const SEATS: readonly Seat[] = ['North', 'East', 'South', 'West'];
const sideOf = (seat: Seat): Side => (seat === 'North' || seat === 'South' ? 'N/S' : 'E/W');

interface Options {
  boards: number; seed: number; library: boolean; ruleset: Ruleset | null;
  base: string; variants: [string, string][]; lines: boolean; gross: number;
}

/** One variant on one board, against today's robots. */
interface Change {
  tricks: number;            // the declaring side's, more or fewer
  points: number;            // from the declaring side
  given: [number, number];   // tricks given away, declaring side and defence, more or fewer
  /** The first card played differently: its number, seat, both cards, and what
   *  it's worth to the side that played it, from the same position. */
  first?: [number, Seat, string, string, number];
}
interface Row {
  deal: number; board: number; contract: string | null; tricks: number;
  changes: Record<string, Change>;
  hands?: string[]; lines?: Record<string, string[]>;
  /** --gross: tricks given away from that trick on, [declaring side, defence]. */
  gross?: Record<string, [number, number]>;
}

const copy = (hands: Hands): Hands =>
  Object.fromEntries(SEATS.map((s) => [s, [...hands[s]]])) as Hands;

interface Played { cards: Card[]; seats: Seat[]; tricks: number }

/** The robots' play of one board, by the switches as they stand. */
function playOut(deal0: Hands, contract: Contract, auction: AuctionState, alerts: Record<number, string>,
  ruleset: Ruleset | null): Played {
  const hands = copy(deal0);
  const shown = shownLengths(auction.calls as [Seat, string][], alerts, auction.vulnerability);
  const played: Card[] = [];
  const history: Play[][] = [];
  const seats: Seat[] = [];
  let leader = contract.leader;
  let tricks = 0;
  for (let n = 0; n < 13; n++) {
    const trick: Play[] = [];
    for (const seat of clockwiseFrom(leader)) {
      const c = robotPlay(ruleset, seat, hands[seat], trick, contract.trump, played,
        visibleHands(seat, contract, hands), history, shown);
      removeCard(hands[seat], c);
      trick.push([seat, c]);
      seats.push(seat);
    }
    leader = resolveTrick(trick, contract.trump, ruleset);
    if (sideOf(leader) === contract.side) tricks++;
    history.push(trick);
    played.push(...trick.map(([, c]) => c));
  }
  return { cards: played, seats, tricks };
}

/** Tricks each side gave away from card `from` on, double dummy: [the
 *  declaring side, the defence], and each legal card's value at `from`. */
function givenAway(dd: DdSolver, hands: Hands, contract: Contract, line: Played, from: number,
  ruleset: Ruleset | null): { given: [number, number]; at: Map<string, number> } {
  dd.load({ hands, leader: contract.leader, strain: contract.strain, plays: line.cards, ruleset });
  const given: [number, number] = [0, 0];
  let at = new Map<string, number>();
  for (let i = 51; i >= from; i--) {
    at = dd.analyse(i);
    const side = sideOf(line.seats[i]);
    const best = side === 'N/S' ? Math.max(...at.values()) : Math.min(...at.values());
    given[side === contract.side ? 0 : 1] += Math.abs(best - at.get(cardKey(line.cards[i]))!);
  }
  return { given, at };
}

async function run(o: Options, shard: number, shards: number, post: (row: Row) => void): Promise<void> {
  const wasm = readFileSync(new URL('../../frontend/src/lib/dd/solver.wasm', import.meta.url));
  await useWasm(wasm);
  const dd = await DdSolver.fromBytes(wasm);
  const variants = o.variants.map(([name, set]) => [name, parseSwitches(set)] as const);
  const baseline = parseSwitches(o.base);
  const playWith = (set: ReturnType<typeof parseSwitches>, play: () => Played): Played => {
    const undo = applySwitches(set);
    try { return play(); } finally { undo(); }
  };
  const deals = o.library ? library.deals.slice(0, o.boards) : null;
  for (let k = shard; k < (deals?.length ?? o.boards); k += shards) {
    const hands: Hands = deals
      ? Object.fromEntries(SEATS.map((s) => [s, parseHand(deals[k].hands[s])])) as Hands
      : deal(prng(o.seed * 1_000_003 + k));
    // The play reads no vulnerability of its own, but the auction may.
    for (const board of deals ? Array.from({ length: 16 }, (_, i) => i + 1) : [1 + (k % 16)]) {
      const auction = new AuctionState(DEALER_ROTATION[(board - 1) % 4], VUL_ROTATION[(board - 1) % 16],
        o.ruleset ?? undefined);
      const alerts: Record<number, string> = {};
      while (!auction.isComplete) {
        const who = auction.currentPlayer();
        const [call, why] = robotBidExplained(who, hands[who], auction, alerts);
        alerts[auction.calls.length] = why;
        auction.applyCall(who, call);
      }
      const contract = auction.getContract();
      const id = deals ? deals[k].id : k;
      if (!contract) {
        post({ deal: id, board, contract: null, tricks: 0, changes: {} });
        continue;
      }
      const play = () => playOut(hands, contract, auction, alerts, o.ruleset);
      const base = playWith(baseline, play);
      const points = (tricks: number) => {
        const r = scoreContract(contract, { [contract.side]: tricks,
          [contract.side === 'N/S' ? 'E/W' : 'N/S']: 13 - tricks } as Record<Side, number>);
        return r.winner === contract.side ? r.points : -r.points;
      };
      const row: Row = { deal: id, board, tricks: base.tricks, changes: {},
        contract: `${contract.level}${contract.strain}${{ None: '', X: 'X', XX: 'XX' }[contract.doubled]} ${contract.declarer}` };
      const lines: Record<string, string[]> = { base: base.cards.map(cardKey) };
      const gross = (line: Played) => givenAway(dd, hands, contract, line, 4 * (o.gross - 1), o.ruleset).given;
      if (o.gross) row.gross = { base: gross(base) };
      for (const [name, set] of variants) {
        const line = playWith(set, play);
        const i = line.cards.findIndex((c, n) => cardKey(c) !== cardKey(base.cards[n]));
        if (row.gross) row.gross[name] = i < 0 ? row.gross.base : gross(line);
        if (i < 0) {
          row.changes[name] = { tricks: 0, points: 0, given: [0, 0] };
          continue;
        }
        const before = givenAway(dd, hands, contract, base, i, o.ruleset);
        const after = givenAway(dd, hands, contract, line, i, o.ruleset);
        const [is, was] = [cardKey(line.cards[i]), cardKey(base.cards[i])];
        const gain = after.at.get(is)! - after.at.get(was)!;
        row.changes[name] = {
          tricks: line.tricks - base.tricks, points: points(line.tricks) - points(base.tricks),
          given: [after.given[0] - before.given[0], after.given[1] - before.given[1]],
          first: [i, line.seats[i], is, was, sideOf(line.seats[i]) === 'N/S' ? gain : -gain],
        };
        lines[name] = line.cards.map(cardKey);
      }
      if (o.lines) { row.hands = SEATS.map((s) => hands[s].map(cardKey).join(' ')); row.lines = lines; }
      clearPositionMemo();
      dd.unload();
      post(row);
    }
  }
}

/** Mean and t of `xs` a board, each deal's boards averaged first. */
function paired(rows: Row[], of: (r: Row) => number): string {
  const byDeal = new Map<number, number[]>();
  for (const r of rows) byDeal.set(r.deal, [...byDeal.get(r.deal) ?? [], of(r)]);
  const xs = [...byDeal.values()].map((v) => v.reduce((a, b) => a + b, 0) / v.length);
  const n = xs.length;
  const mean = xs.reduce((a, b) => a + b, 0) / n;
  const se = Math.sqrt(xs.reduce((a, x) => a + (x - mean) ** 2, 0) / (n - 1) / n);
  return `${mean >= 0 ? '+' : ''}${mean.toFixed(3)} (t ${se ? (mean / se).toFixed(2) : '0'})`;
}

export function report(rows: Row[], variants: [string, string][]): string[] {
  const played = rows.filter((r) => r.contract);
  const out = [`${rows.length} boards, ${rows.length - played.length} passed out`];
  for (const name of Object.keys(played[0]?.gross ?? {})) {
    const [d, f] = [0, 1].map((k) => paired(played, (r) => r.gross![name][k]).replace(/ \(t.*/, ''));
    out.push(`${name}: tricks given away a board, late in the hand: declaring side ${d}, defence ${f}`);
  }
  for (const [name, set] of variants) {
    const of = (r: Row) => r.changes[name];
    const changed = played.filter((r) => of(r).first);
    out.push('', `${name}${set && ` (${set})`}: ${changed.length} of ${played.length} boards played differently`,
      `  declaring side, a board: ${paired(played, (r) => of(r).tricks)} tricks, ${paired(played, (r) => of(r).points)} points`,
      `  tricks given away, a board: declaring side ${paired(played, (r) => of(r).given[0])}, defence ${paired(played, (r) => of(r).given[1])}`);
    for (const [title, declaring] of [['declaring side', true], ['defence', false]] as const) {
      const firsts = changed.map((r) => ({ f: of(r).first!, side: (r.contract!.endsWith('North') || r.contract!.endsWith('South') ? 'N/S' : 'E/W') as Side }))
        .filter(({ f, side }) => (sideOf(f[1]) === side) === declaring).map(({ f }) => f[4]);
      if (firsts.length) {
        out.push(`  first card played differently, by the ${title}: ${firsts.length} boards, `
          + `${firsts.filter((g) => g > 0).length} better, ${firsts.filter((g) => g < 0).length} worse, `
          + `${firsts.reduce((a, b) => a + b, 0)} tricks`);
      }
    }
  }
  return out;
}

if (!isMainThread) {
  const { options, shard, shards } = workerData as { options: Options; shard: number; shards: number };
  await run(options, shard, shards, (row) => parentPort!.postMessage(row));
} else {
  const args = process.argv.slice(2);
  const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
  const options: Options = {
    boards: Number(args.find((a) => /^\d+$/.test(a)) ?? 2000), seed: Number(flag('seed') ?? 1),
    library: args.includes('--library'), ruleset: args.includes('--belted') ? BELTED : null, base: flag('base') ?? '',
    variants: args.filter((a) => /^\w+:/.test(a)).map((a) => [a.slice(0, a.indexOf(':')), a.slice(a.indexOf(':') + 1)]),
    lines: args.includes('--lines'), gross: Number(flag('gross') ?? 0),
  };
  for (const set of [options.base, ...options.variants.map(([, v]) => v)]) parseSwitches(set);   // a bad name stops here, not in a worker
  const shards = Number(flag('workers') ?? availableParallelism());
  const started = performance.now();
  const rows: Row[] = [];
  let told = 0;
  await Promise.all(Array.from({ length: shards }, (_, shard) => new Promise<void>((done, fail) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { options, shard, shards } });
    w.on('message', (row: Row) => {
      rows.push(row);
      const minutes = Math.floor((performance.now() - started) / 60_000);
      if (minutes > told) { told = minutes; console.error(`${rows.length} boards, ${minutes} min`); }
    });
    w.on('error', fail);
    w.on('exit', (code) => (code ? fail(new Error(`worker ${shard} stopped with ${code}`)) : done()));
  })));
  rows.sort((a, b) => a.deal - b.deal || a.board - b.board);
  const out = flag('out');
  if (out) writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  console.log(`${options.library ? 'challenge library' : `fresh deals, seed ${options.seed}`}`
    + `${options.ruleset === BELTED ? ', belted' : ''}: ${((performance.now() - started) / 1000).toFixed(0)} s on ${shards} threads`);
  for (const line of report(rows, options.variants)) console.log(line);
}
