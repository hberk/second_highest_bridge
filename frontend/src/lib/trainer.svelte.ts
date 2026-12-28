// Bidding training: you bid South with a robot partner and robot opponents,
// and the board ends with the auction. There is no card play. The contract is
// scored double dummy by lookup and compared with par, so the recap shows the
// moment the auction ends (docs/FRONTEND.md, "Bidding training").
//
// The deals and their scoring are in trainingDeals.ts, which the Worker
// shares to score a shared board.
import { STRAINS, parseHand, type Card, type Seat, type Side, type Strain, type Suit, type Vulnerability } from './engine/card';
import { AuctionState, DEALER_ROTATION, PLAYERS, VUL_ROTATION, cleanAlert, type CallRecord, type Contract } from './engine/auction';
import { FORCED_ALERT, forcedDoubles, robotBidExplained } from './engine/belt';
import { BELT, BELTED, DEFAULT_RULESET, forcedDouble, type Ruleset } from './engine/rulesets';
import { Hand } from './engine/gib';
import { type Par } from './engine/challenge';
import {
  AUCTION_GUARD, contractScore, robotAuction, trainingDealIds, trainingDeals, trainingHands, trainingPar,
} from './trainingDeals';
import { callMeanings } from './meanings';
import { robotReadings, type Readings } from './alerts';
import { browserStorage, newerSave } from './saves';

export { contractScore, nsTricks, trainingDealIds, trainingPar } from './trainingDeals';

const HUMAN: Seat = 'South';
export const TRAINING_KEY = 'shb-training-v1';
/** Buy it or belt it's training: its own deals, log and board in progress. */
export const BELT_TRAINING_KEY = 'shb-training-belt-v1';
export const BELTED_TRAINING_KEY = 'shb-training-belted-v1';
/** The training save's format: a change bumps it, as saves.ts's SAVE_VERSION. */
export const TRAINING_VERSION = 1;
/** One of your calls, looked at after the auction. */
export interface CallCheck {
  index: number;
  call: string;
  /** What the robots take the call to mean here (their alert), if anything. */
  meaning: string | null;
  /** What a robot would have called with your hand. */
  robot: string;
  /** What your hand holds where it falls outside the meaning. */
  misfits: string[];
}

export interface Recap {
  dealId: number;
  contract: Contract | null;
  tricks: number;
  score: number;
  par: Par;
  /** score - par: zero at best, negative when the auction gave points away. */
  diff: number;
  robotContract: Contract | null;
  robotScore: number;
  /** The robots' own auction on this board, all four seats, with their alerts. */
  robotCalls: CallRecord[];
  robotAlerts: Record<number, string>;
  /** The first call where your auction and the robots' part, or null when
   *  they are the same. */
  parting: number | null;
  checks: CallCheck[];
  /** Strain -> declarer -> the declaring side's tricks double dummy, all four
   *  seats: the score uses the real declarer's count, which can be a trick short
   *  of partner's, and E/W's notrump count isn't 13 less N/S's (the lead switches). */
  dd: Record<Strain, Record<Seat, number>>;
  judge: { you: number; partner: number };
  hcp: { you: number; partner: number };
  /** The longest suit N/S hold together, and its length. */
  fit: { suit: Suit; length: number };
}

export interface TrainingLogEntry {
  deal_id: number;
  board_num: number;
  score: number;
  par: number;
  diff: number;
  /** The whole auction and its alerts, so the board can be looked at again
   *  (History). Boards saved before December 2026 have none. */
  calls?: CallRecord[];
  alerts?: Record<number, string>;
}

/** A board trained earlier, opened from the history: the deal, your auction
 *  (null when it was saved without one) and its recap. */
export interface PastBoard {
  entry: TrainingLogEntry;
  boardNum: number;
  dealer: Seat;
  vulnerability: Vulnerability;
  hands: Record<Seat, Card[]>;
  calls: CallRecord[] | null;
  recap: Recap;
}

/** Your boards against par, and against today's robots on the same boards. */
export interface Tally {
  boards: number;
  /** Per board, rounded: your score less par, and less the robots'. */
  vsPar: number;
  vsRobots: number;
  /** Boards you scored more than the robots, the same, less. */
  better: number;
  same: number;
  worse: number;
}

/** The board being bid, so a reload carries on with it rather than dealing
 *  a new hand (which would let a hand be skipped). */
interface CurrentBoard {
  boardNum: number;
  dealId: number;
  calls: CallRecord[];
  alerts: Record<number, string>;
}

interface SavedTraining {
  version: typeof TRAINING_VERSION;
  boardNum: number;
  log: TrainingLogEntry[];
  /** The score counts the log from here on: "Reset score" moves it to the
   *  end. The boards before stay in the log, so their deals aren't dealt again. */
  scoreFrom?: number;
  current?: CurrentBoard;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const isCount = (v: unknown): boolean => Number.isInteger(v) && (v as number) >= 0;

const isCalls = (v: unknown): v is CallRecord[] => Array.isArray(v)
  && v.every((c) => Array.isArray(c) && c.length === 2 && PLAYERS.includes(c[0]) && typeof c[1] === 'string');
const isAlerts = (v: unknown): v is Record<number, string> =>
  isObject(v) && Object.values(v).every((a) => typeof a === 'string');

function isLogEntry(v: unknown): v is TrainingLogEntry {
  return isObject(v) && isCount(v.deal_id) && isCount(v.board_num)
    && Number.isFinite(v.score) && Number.isFinite(v.par) && Number.isFinite(v.diff);
}

/** A log entry as read back: an auction that is damaged is dropped, the
 *  board's score kept. */
function cleanEntry(v: TrainingLogEntry): TrainingLogEntry {
  const { calls, alerts, ...rest } = v;
  return isCalls(calls) && isAlerts(alerts) ? { ...rest, calls, alerts } : rest;
}

/** A saved board against today's par. Par was once N/S's best contract
 *  alone; the score stands, so only par and the gap are worked out again. */
function repriced(e: TrainingLogEntry, ruleset: Ruleset): TrainingLogEntry {
  if (!trainingDeals(ruleset).has(e.deal_id) || e.board_num < 1) return e;
  const par = trainingPar(e.deal_id, VUL_ROTATION[(e.board_num - 1) % 16], ruleset).score;
  return { ...e, par, diff: e.score - par };
}

function isCurrent(v: unknown, ruleset: Ruleset): v is CurrentBoard {
  return isObject(v) && isCount(v.boardNum) && (v.boardNum as number) > 0 && trainingDeals(ruleset).has(v.dealId as number)
    && isCalls(v.calls) && isAlerts(v.alerts);
}

const SYM: Record<string, string> = { S: '♠', H: '♥', D: '♦', C: '♣' };

/** Where `hand` falls outside an alert's HCP range or suit lengths, as what
 *  the hand holds instead ("16 HCP", "4 ♠"). */
export function misfits(alert: string, hand: Card[]): string[] {
  const h = new Hand(hand);
  const out: string[] = [];
  const range = /(\d+)-(\d+) HCP/.exec(alert);
  const floor = /(\d+)\+ HCP/.exec(alert);
  if (range && (h.hcp < +range[1] || h.hcp > +range[2])) out.push(`${h.hcp} HCP`);
  else if (floor && h.hcp < +floor[1]) out.push(`${h.hcp} HCP`);
  for (const m of alert.matchAll(/(\d+)\+ ([♠♥♦♣])/g)) {
    const suit = (Object.keys(SYM) as Suit[]).find((s) => SYM[s] === m[2])!;
    if (h.len[suit] < +m[1]) out.push(`${h.len[suit]} ${m[2]}`);
  }
  return out;
}

/** Today's robots' score on a board already trained: rerun rather than
 *  saved, so a robot change shows at once on every board you have bid. */
const robotScores = new Map<string, number>();
function robotScore(e: TrainingLogEntry, ruleset: Ruleset): number {
  const key = `${ruleset}:${e.deal_id}:${e.board_num}`;
  let n = robotScores.get(key);
  if (n === undefined) {
    n = contractScore(e.deal_id, robotAuction(e.deal_id, e.board_num, ruleset).robots.getContract(), ruleset).score;
    robotScores.set(key, n);
  }
  return n;
}

export class Trainer {
  boardNum = $state(0);
  dealId = $state(0);
  dealer = $state<Seat>('North');
  vulnerability = $state<Vulnerability>('None');
  hands = $state.raw<Record<Seat, Card[]>>({ North: [], East: [], South: [], West: [] });
  calls = $state<CallRecord[]>([]);
  alerts = $state<Record<number, string>>({});
  recap = $state.raw<Recap | null>(null);
  /** A board from the history, open for a look; the board being bid waits. */
  viewing = $state.raw<PastBoard | null>(null);
  log = $state<TrainingLogEntry[]>([]);
  /** Where the score starts in the log (see SavedTraining.scoreFrom). */
  scoreFrom = $state(0);
  /** A newer release saved this training since the page loaded: it is no
   *  longer saved here (Game.outdated). */
  outdated = $state(false);
  /** Called once a board's recap is ready. App.svelte shares it from here
   *  (share.ts) when Share results is on; nothing here reaches the network. */
  onRecap: ((recap: Recap, board: { dealId: number; boardNum: number; calls: CallRecord[] }) => void) | null = null;

  auction = $derived.by(() => {
    const a = new AuctionState(this.dealer, this.vulnerability, this.ruleset);
    for (const [p, c] of this.calls) a.applyCall(p, c);
    return a;
  });

  /** Robot passes say why they passed, which reads their cards out; hidden
   *  until the auction is over, as at the table. */
  liveAlerts = $derived.by(() => {
    if (this.recap) return this.alerts;
    const out: Record<number, string> = {};
    for (const [i, why] of Object.entries(this.alerts)) {
      const call = this.calls[Number(i)];
      if (call && (call[1] !== 'Pass' || call[0] === HUMAN)) out[Number(i)] = why;
    }
    return out;
  });

  /** Over every board trained, or the last `last`. */
  tally(last?: number): Tally | null {
    const scored = this.log.slice(this.scoreFrom);
    const log = last ? scored.slice(-last) : scored;
    if (!log.length) return null;
    let vsPar = 0, vsRobots = 0, better = 0, same = 0, worse = 0;
    for (const e of log) {
      const r = robotScore(e, this.ruleset);
      vsPar += e.diff;
      vsRobots += e.score - r;
      if (e.score > r) better++; else if (e.score < r) worse++; else same++;
    }
    const per = (n: number) => Math.round(n / log.length);
    return { boards: log.length, vsPar: per(vsPar), vsRobots: per(vsRobots), better, same, worse };
  }

  /** `ruleset`: Buy it or belt it trains on its own deals, under its own key. */
  constructor(private storage: Storage | null = browserStorage(),
              private random: () => number = Math.random,
              readonly ruleset: Ruleset = DEFAULT_RULESET) {
    this.key = ruleset === BELT ? BELT_TRAINING_KEY : ruleset === BELTED ? BELTED_TRAINING_KEY : TRAINING_KEY;
    const saved = this.load();
    if (saved) {
      this.boardNum = saved.boardNum;
      this.log = saved.log;
      this.scoreFrom = Math.min(saved.scoreFrom ?? 0, saved.log.length);
    }
    if (!(saved?.current && this.resume(saved.current))) this.newBoard();
  }

  /** The saved training, checked as deep as it is read: a damaged save
   *  starts training afresh (or drops the bad log entries) rather than
   *  stopping the app from loading. */
  private load(): SavedTraining | null {
    try {
      const raw = this.storage?.getItem(this.key);
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (!isObject(v) || v.version !== TRAINING_VERSION || !Array.isArray(v.log) || !isCount(v.boardNum)) return null;
      return {
        version: TRAINING_VERSION,
        boardNum: v.boardNum as number,
        log: v.log.filter(isLogEntry).map(cleanEntry).map((e) => repriced(e, this.ruleset)),
        scoreFrom: isCount(v.scoreFrom) ? v.scoreFrom as number : 0,
        current: isCurrent(v.current, this.ruleset) ? v.current : undefined,
      };
    } catch {
      return null;
    }
  }

  private save(): void {
    if (newerSave(this.storage, this.key, TRAINING_VERSION)) {
      this.outdated = true;
      return;
    }
    const current: CurrentBoard | undefined = this.recap ? undefined : {
      boardNum: this.boardNum,
      dealId: this.dealId,
      calls: $state.snapshot(this.calls) as CallRecord[],
      alerts: $state.snapshot(this.alerts),
    };
    try {
      this.storage?.setItem(this.key, JSON.stringify({
        version: TRAINING_VERSION,
        // The last board finished: a board in progress is counted when it ends.
        boardNum: this.recap ? this.boardNum : this.boardNum - 1,
        log: $state.snapshot(this.log),
        scoreFrom: this.scoreFrom,
        current,
      } satisfies SavedTraining));
    } catch { /* storage full or blocked: training carries on */ }
  }

  /** Pick up a board saved half-bid. False when its calls no longer replay
   *  (a changed deal file, say), and a new board is dealt instead. */
  private resume(saved: CurrentBoard): boolean {
    const dealer = DEALER_ROTATION[(saved.boardNum - 1) % 4];
    const vulnerability = VUL_ROTATION[(saved.boardNum - 1) % 16];
    try {
      const auction = new AuctionState(dealer, vulnerability, this.ruleset);
      for (const [p, c] of saved.calls) auction.applyCall(p, c);
      if (auction.isComplete) return false;
    } catch {
      return false;
    }
    this.boardNum = saved.boardNum;
    this.dealId = saved.dealId;
    this.dealer = dealer;
    this.vulnerability = vulnerability;
    this.hands = trainingHands(saved.dealId, this.ruleset);
    this.calls = saved.calls;
    this.alerts = saved.alerts;
    this.recap = null;
    this.advance();
    return true;
  }

  /** The next deal not trained yet (all of them once used up, over again),
   *  dealer and vulnerability rotating with the board number. */
  newBoard(dealId: number | null = null): void {
    const done = new Set(this.log.map((e) => e.deal_id));
    const ids = trainingDealIds(this.ruleset);
    const fresh = ids.filter((i) => !done.has(i));
    const pool = fresh.length ? fresh : ids;
    const n = this.boardNum + 1;
    this.boardNum = n;
    this.dealId = dealId ?? pool[Math.floor(this.random() * pool.length)];
    this.dealer = DEALER_ROTATION[(n - 1) % 4];
    this.vulnerability = VUL_ROTATION[(n - 1) % 16];
    this.hands = trainingHands(this.dealId, this.ruleset);
    this.calls = [];
    this.alerts = {};
    this.recap = null;
    this.advance();
    if (!this.recap) this.save();
  }

  /** Your score back to zero: the boards trained so far stop counting, and
   *  the tally starts again from the next board. */
  resetScore(): void {
    this.scoreFrom = this.log.length;
    this.save();
  }

  humanBids(call: string, alert = ''): void {
    const auction = this.auction;
    if (auction.isComplete || auction.currentPlayer() !== HUMAN) return;
    if (!auction.legalCalls().includes(call)) return;
    const why = cleanAlert(alert);
    if (why) this.alerts[this.calls.length] = why;
    this.calls.push([HUMAN, call]);
    this.advance();
    if (!this.recap) this.save();
  }

  /** The hint: the call a robot would make in your seat now, and its alert.
   *  It marks nothing; the board counts as any other. */
  hint(): { call: string; why: string } | null {
    const auction = this.auction;
    if (auction.isComplete || auction.currentPlayer() !== HUMAN) return null;
    const [call, why] = robotBidExplained(HUMAN, this.hands.South, auction, this.robotAlerts());
    return { call, why: cleanAlert(why) };
  }

  /** What a robot bidder reads, by call, before call `upTo`: the robots'
   *  alerts, and your calls as the robots would mean them (as Game.robotAlerts). */
  private robotAlerts(upTo = this.calls.length, b: Board = this.board()): Record<number, string> {
    const read = robotReadings(b.dealer, b.vulnerability, b.calls.slice(0, upTo), b.alerts,
      (i) => b.calls[i]?.[0] === HUMAN, this.readings, this.ruleset);
    // Your forced double shows nothing, as the robots' own does.
    if (forcedDouble(this.ruleset)) {
      const auction = new AuctionState(b.dealer, b.vulnerability, this.ruleset);
      for (const [p, c] of b.calls.slice(0, upTo)) auction.applyCall(p, c);
      for (const i of forcedDoubles(auction)) read[i] = FORCED_ALERT;
    }
    return read;
  }

  private board(): Board {
    return { dealId: this.dealId, boardNum: this.boardNum, dealer: this.dealer, vulnerability: this.vulnerability,
      hands: this.hands, calls: this.calls, alerts: this.alerts };
  }

  /** Open board `index` of the log for a look (null closes it). */
  open(index: number | null): void {
    const entry = index === null ? undefined : this.log[index];
    if (!entry) { this.viewing = null; return; }
    const b: Board = {
      dealId: entry.deal_id, boardNum: entry.board_num,
      dealer: DEALER_ROTATION[(entry.board_num - 1) % 4], vulnerability: VUL_ROTATION[(entry.board_num - 1) % 16],
      hands: trainingHands(entry.deal_id, this.ruleset), calls: entry.calls ?? [], alerts: entry.alerts ?? {},
    };
    let calls: CallRecord[] | null = null;
    let contract: Contract | null = null;
    if (entry.calls) {
      try {
        const a = new AuctionState(b.dealer, b.vulnerability, this.ruleset);
        for (const [p, c] of entry.calls) a.applyCall(p, c);
        if (a.isComplete) { calls = entry.calls; contract = a.getContract(); }
      } catch { /* a changed deal file: show it as a board saved without its auction */ }
    }
    if (!calls) b.calls = [];
    const recap = this.buildRecap(b, contract);
    this.viewing = { entry, boardNum: b.boardNum, dealer: b.dealer, vulnerability: b.vulnerability, hands: b.hands, calls,
      recap: calls ? recap : { ...recap, score: entry.score, diff: entry.score - recap.par.score, parting: null, checks: [] } };
  }

  /** The contract each board of the log ended in, when its auction was kept. */
  contractOf(e: TrainingLogEntry): Contract | null | undefined {
    if (!e.calls) return undefined;
    try {
      const a = new AuctionState(DEALER_ROTATION[(e.board_num - 1) % 4], VUL_ROTATION[(e.board_num - 1) % 16], this.ruleset);
      for (const [p, c] of e.calls) a.applyCall(p, c);
      return a.isComplete ? a.getContract() : undefined;
    } catch {
      return undefined;
    }
  }

  /** The robots' score on a board of the log (today's robots). */
  robotScoreOf(e: TrainingLogEntry): number {
    return robotScore(e, this.ruleset);
  }

  private key: string;

  /** The robots' reading of each of your calls, by auction (`alerts.ts`). */
  private readings: Readings = new Map();

  private advance(): void {
    const auction = new AuctionState(this.dealer, this.vulnerability, this.ruleset);
    for (const [p, c] of this.calls) auction.applyCall(p, c);
    while (!auction.isComplete && auction.currentPlayer() !== HUMAN && auction.calls.length < AUCTION_GUARD) {
      const who = auction.currentPlayer();
      const [call, why] = robotBidExplained(who, this.hands[who], auction, this.robotAlerts());
      this.alerts[auction.calls.length] = why;
      auction.applyCall(who, call);
      this.calls.push([who, call]);
    }
    if (auction.isComplete) this.finish(auction);
  }

  private finish(auction: AuctionState): void {
    const id = this.dealId;
    this.recap = this.buildRecap(this.board(), auction.getContract());
    robotScores.set(`${this.ruleset}:${id}:${this.boardNum}`, this.recap.robotScore);
    this.log.push({ deal_id: id, board_num: this.boardNum, score: this.recap.score, par: this.recap.par.score,
      diff: this.recap.diff, calls: $state.snapshot(this.calls) as CallRecord[], alerts: $state.snapshot(this.alerts) });
    this.save();
    try {
      this.onRecap?.(this.recap, { dealId: id, boardNum: this.boardNum, calls: $state.snapshot(this.calls) as CallRecord[] });
    } catch {
      // Sharing never stops the training.
    }
  }

  /** The recap of a board whose auction ended in `contract`. */
  private buildRecap(b: Board, contract: Contract | null): Recap {
    const id = b.dealId;
    const mine = contractScore(id, contract, this.ruleset);
    const par = trainingPar(id, b.vulnerability, this.ruleset);

    // The robots in all four seats, the same board.
    const { robots, robotAlerts } = robotAuction(id, b.boardNum, this.ruleset);
    const robotContract = robots.getContract();
    const robotCalls = [...robots.calls] as CallRecord[];
    const longest = Math.max(robotCalls.length, b.calls.length);
    let parting: number | null = null;
    for (let i = 0; i < longest && parting === null; i++) {
      if (robotCalls[i]?.[1] !== b.calls[i]?.[1]) parting = i;
    }

    const checks: CallCheck[] = [];
    b.calls.forEach(([who, call], i) => {
      if (who !== HUMAN) return;
      const prefix = new AuctionState(b.dealer, b.vulnerability, this.ruleset);
      for (const [p, c] of b.calls.slice(0, i)) prefix.applyCall(p, c);
      const [robot] = robotBidExplained(HUMAN, b.hands.South, prefix, this.robotAlerts(i, b));
      const meaning = call === 'Pass' ? null : callMeanings(prefix).get(call) ?? null;
      checks.push({ index: i, call, meaning, robot, misfits: meaning ? misfits(meaning, b.hands.South) : [] });
    });

    const you = new Hand(b.hands.South);
    const partner = new Hand(b.hands.North);
    const fitSuit = (['S', 'H', 'D', 'C'] as Suit[]).reduce((a, s) =>
      (you.len[s] + partner.len[s] > you.len[a] + partner.len[a] ? s : a));
    return {
      dealId: id,
      contract,
      tricks: mine.tricks,
      score: mine.score,
      par,
      diff: mine.score - par.score,
      robotContract,
      robotScore: contractScore(id, robotContract, this.ruleset).score,
      robotCalls,
      robotAlerts,
      parting,
      checks,
      dd: Object.fromEntries(STRAINS.map((s) =>
        [s, Object.fromEntries(PLAYERS.map((seat) => [seat, trainingDeals(this.ruleset).get(id)!.tricks[`${s}:${seat}`]]))])) as Record<Strain, Record<Seat, number>>,
      judge: { you: you.judge, partner: partner.judge },
      hcp: { you: you.hcp, partner: partner.hcp },
      fit: { suit: fitSuit, length: you.len[fitSuit] + partner.len[fitSuit] },
    };
  }
}

/** One board, being bid or looked at again. */
interface Board {
  dealId: number;
  boardNum: number;
  dealer: Seat;
  vulnerability: Vulnerability;
  hands: Record<Seat, Card[]>;
  calls: CallRecord[];
  alerts: Record<number, string>;
}
