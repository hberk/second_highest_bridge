// Bidding training: you bid South with a robot partner and robot opponents,
// and the board ends with the auction. There is no card play. The contract is
// scored double dummy by lookup and compared with par, so the recap shows the
// moment the auction ends (docs/FRONTEND.md, "Bidding training").
//
// The deals are their own (`data/training_deals.json`, from
// research/solve_training_deals.py), never the challenge library's: a hand
// met in training would be a hand already seen in Challenge (the user's call,
// 2026-10-27). Like the library, every deal is solved in all five strains for
// all four declarers, so any contract the auction reaches has an exact count.
import training from '$root/data/training_deals.json';
import { STRAINS, parseHand, type Card, type Seat, type Side, type Strain, type Suit, type Vulnerability } from './engine/card';
import { AuctionState, DEALER_ROTATION, PLAYERS, VUL_ROTATION, cleanAlert, type CallRecord, type Contract } from './engine/auction';
import { aiBidExplained } from './engine/ai';
import { Hand } from './engine/gib';
import { parFromTricks, scoreFor, type Par } from './engine/challenge';
import { callMeanings } from './meanings';
import { robotReadings, type Readings } from './alerts';
import { browserStorage } from './saves';

interface TrainingDeal {
  id: number;
  hands: Record<Seat, string>;
  /** "<strain>:<declarer>" -> tricks the declaring side takes, double dummy. */
  tricks: Record<string, number>;
}

const DEALS = new Map<number, TrainingDeal>(
  (training.deals as TrainingDeal[]).map((d) => [d.id, d]),
);

const HUMAN: Seat = 'South';
export const TRAINING_KEY = 'shb-training-v1';
/** A safety stop for the robots' loop. Not challenge.ts's 60: a person can
 *  drive a legal auction far past that (it can run to 319 calls), and a
 *  stop short of the end leaves a robot to call and nothing to tap. */
const AUCTION_GUARD = 320;

export function trainingDealIds(): number[] {
  return [...DEALS.keys()].sort((a, b) => a - b);
}

function handsOf(dealId: number): Record<Seat, Card[]> {
  const raw = DEALS.get(dealId)!.hands;
  return Object.fromEntries(PLAYERS.map((s) => [s, parseHand(raw[s])])) as Record<Seat, Card[]>;
}

/** N/S's tricks in `strain` with `declarer`, or the better partner's. */
export function nsTricks(dealId: number, strain: Strain, declarer?: Seat): number {
  const t = DEALS.get(dealId)!.tricks;
  const seats: Seat[] = declarer ? [declarer] : ['North', 'South'];
  // E/W declaring: N/S take what E/W don't.
  return Math.max(...seats.map((s) => (s === 'East' || s === 'West' ? 13 - t[`${strain}:${s}`] : t[`${strain}:${s}`])));
}

/** Duplicate par from N/S, both sides bidding: challenge.ts's `par`, on these deals. */
export function trainingPar(dealId: number, vulnerability: Vulnerability): Par {
  const t = DEALS.get(dealId)!.tricks;
  const seats: Record<Side, Seat[]> = { 'N/S': ['North', 'South'], 'E/W': ['East', 'West'] };
  return parFromTricks((strain, side) => Math.max(...seats[side].map((s) => t[`${strain}:${s}`])),
    'N/S', vulnerability);
}

/** The double dummy score from N/S of a contract on a training deal. */
export function contractScore(dealId: number, contract: Contract | null): { tricks: number; score: number } {
  if (!contract) return { tricks: 0, score: 0 };
  const t = DEALS.get(dealId)!.tricks[`${contract.strain}:${contract.declarer}`];
  return { tricks: t, score: scoreFor('N/S', contract, t) };
}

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
  version: 1;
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

function isLogEntry(v: unknown): v is TrainingLogEntry {
  return isObject(v) && isCount(v.deal_id) && isCount(v.board_num)
    && Number.isFinite(v.score) && Number.isFinite(v.par) && Number.isFinite(v.diff);
}

/** A saved board against today's par. Par was once N/S's best contract
 *  alone; the score stands, so only par and the gap are worked out again. */
function repriced(e: TrainingLogEntry): TrainingLogEntry {
  if (!DEALS.has(e.deal_id) || e.board_num < 1) return e;
  const par = trainingPar(e.deal_id, VUL_ROTATION[(e.board_num - 1) % 16]).score;
  return { ...e, par, diff: e.score - par };
}

function isCurrent(v: unknown): v is CurrentBoard {
  return isObject(v) && isCount(v.boardNum) && (v.boardNum as number) > 0 && DEALS.has(v.dealId as number)
    && Array.isArray(v.calls)
    && v.calls.every((c) => Array.isArray(c) && c.length === 2 && PLAYERS.includes(c[0]) && typeof c[1] === 'string')
    && isObject(v.alerts) && Object.values(v.alerts).every((a) => typeof a === 'string');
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

/** The robots in all four seats on a deal, dealt as board `boardNum`. */
function robotAuction(dealId: number, boardNum: number) {
  const hands = handsOf(dealId);
  const robots = new AuctionState(DEALER_ROTATION[(boardNum - 1) % 4], VUL_ROTATION[(boardNum - 1) % 16]);
  const robotAlerts: Record<number, string> = {};
  while (!robots.isComplete && robots.calls.length < AUCTION_GUARD) {
    const who = robots.currentPlayer();
    const [call, why] = aiBidExplained(who, hands[who], robots, robotAlerts);
    robotAlerts[robots.calls.length] = why;
    robots.applyCall(who, call);
  }
  return { robots, robotAlerts };
}

/** Today's robots' score on a board already trained: rerun rather than
 *  saved, so a robot change shows at once on every board you have bid. */
const robotScores = new Map<string, number>();
function robotScore(e: TrainingLogEntry): number {
  const key = `${e.deal_id}:${e.board_num}`;
  let n = robotScores.get(key);
  if (n === undefined) {
    n = contractScore(e.deal_id, robotAuction(e.deal_id, e.board_num).robots.getContract()).score;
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
  log = $state<TrainingLogEntry[]>([]);
  /** Where the score starts in the log (see SavedTraining.scoreFrom). */
  scoreFrom = $state(0);
  /** Called once a board's recap is ready. App.svelte shares it from here
   *  (share.ts) when Share results is on; nothing here reaches the network. */
  onRecap: ((recap: Recap, board: { dealId: number; boardNum: number; calls: CallRecord[] }) => void) | null = null;

  auction = $derived.by(() => {
    const a = new AuctionState(this.dealer, this.vulnerability);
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
      const r = robotScore(e);
      vsPar += e.diff;
      vsRobots += e.score - r;
      if (e.score > r) better++; else if (e.score < r) worse++; else same++;
    }
    const per = (n: number) => Math.round(n / log.length);
    return { boards: log.length, vsPar: per(vsPar), vsRobots: per(vsRobots), better, same, worse };
  }

  constructor(private storage: Storage | null = browserStorage(),
              private random: () => number = Math.random) {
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
      const raw = this.storage?.getItem(TRAINING_KEY);
      const v: unknown = raw ? JSON.parse(raw) : null;
      if (!isObject(v) || v.version !== 1 || !Array.isArray(v.log) || !isCount(v.boardNum)) return null;
      return {
        version: 1,
        boardNum: v.boardNum as number,
        log: v.log.filter(isLogEntry).map(repriced),
        scoreFrom: isCount(v.scoreFrom) ? v.scoreFrom as number : 0,
        current: isCurrent(v.current) ? v.current : undefined,
      };
    } catch {
      return null;
    }
  }

  private save(): void {
    const current: CurrentBoard | undefined = this.recap ? undefined : {
      boardNum: this.boardNum,
      dealId: this.dealId,
      calls: $state.snapshot(this.calls) as CallRecord[],
      alerts: $state.snapshot(this.alerts),
    };
    try {
      this.storage?.setItem(TRAINING_KEY, JSON.stringify({
        version: 1,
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
      const auction = new AuctionState(dealer, vulnerability);
      for (const [p, c] of saved.calls) auction.applyCall(p, c);
      if (auction.isComplete) return false;
    } catch {
      return false;
    }
    this.boardNum = saved.boardNum;
    this.dealId = saved.dealId;
    this.dealer = dealer;
    this.vulnerability = vulnerability;
    this.hands = handsOf(saved.dealId);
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
    const ids = trainingDealIds();
    const fresh = ids.filter((i) => !done.has(i));
    const pool = fresh.length ? fresh : ids;
    const n = this.boardNum + 1;
    this.boardNum = n;
    this.dealId = dealId ?? pool[Math.floor(this.random() * pool.length)];
    this.dealer = DEALER_ROTATION[(n - 1) % 4];
    this.vulnerability = VUL_ROTATION[(n - 1) % 16];
    this.hands = handsOf(this.dealId);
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

  /** What a robot bidder reads, by call, before call `upTo`: the robots'
   *  alerts, and your calls as the robots would mean them (as Game.robotAlerts). */
  private robotAlerts(upTo = this.calls.length): Record<number, string> {
    return robotReadings(this.dealer, this.vulnerability, this.calls.slice(0, upTo), this.alerts,
      (i) => this.calls[i]?.[0] === HUMAN, this.readings);
  }

  /** The robots' reading of each of your calls, by auction (`alerts.ts`). */
  private readings: Readings = new Map();

  private advance(): void {
    const auction = new AuctionState(this.dealer, this.vulnerability);
    for (const [p, c] of this.calls) auction.applyCall(p, c);
    while (!auction.isComplete && auction.currentPlayer() !== HUMAN && auction.calls.length < AUCTION_GUARD) {
      const who = auction.currentPlayer();
      const [call, why] = aiBidExplained(who, this.hands[who], auction, this.robotAlerts());
      this.alerts[auction.calls.length] = why;
      auction.applyCall(who, call);
      this.calls.push([who, call]);
    }
    if (auction.isComplete) this.finish(auction);
  }

  private finish(auction: AuctionState): void {
    const id = this.dealId;
    const contract = auction.getContract();
    const mine = contractScore(id, contract);
    const par = trainingPar(id, this.vulnerability);

    // The robots in all four seats, the same board.
    const { robots, robotAlerts } = robotAuction(id, this.boardNum);
    const robotContract = robots.getContract();
    const robotCalls = [...robots.calls] as CallRecord[];
    const longest = Math.max(robotCalls.length, this.calls.length);
    let parting: number | null = null;
    for (let i = 0; i < longest && parting === null; i++) {
      if (robotCalls[i]?.[1] !== this.calls[i]?.[1]) parting = i;
    }

    const checks: CallCheck[] = [];
    this.calls.forEach(([who, call], i) => {
      if (who !== HUMAN) return;
      const prefix = new AuctionState(this.dealer, this.vulnerability);
      for (const [p, c] of this.calls.slice(0, i)) prefix.applyCall(p, c);
      const [robot] = aiBidExplained(HUMAN, this.hands.South, prefix, this.robotAlerts(i));
      const meaning = call === 'Pass' ? null : callMeanings(prefix).get(call) ?? null;
      checks.push({ index: i, call, meaning, robot, misfits: meaning ? misfits(meaning, this.hands.South) : [] });
    });

    const you = new Hand(this.hands.South);
    const partner = new Hand(this.hands.North);
    const fitSuit = (['S', 'H', 'D', 'C'] as Suit[]).reduce((a, s) =>
      (you.len[s] + partner.len[s] > you.len[a] + partner.len[a] ? s : a));
    this.recap = {
      dealId: id,
      contract,
      tricks: mine.tricks,
      score: mine.score,
      par,
      diff: mine.score - par.score,
      robotContract,
      robotScore: contractScore(id, robotContract).score,
      robotCalls,
      robotAlerts,
      parting,
      checks,
      dd: Object.fromEntries(STRAINS.map((s) =>
        [s, Object.fromEntries(PLAYERS.map((seat) => [seat, DEALS.get(id)!.tricks[`${s}:${seat}`]]))])) as Record<Strain, Record<Seat, number>>,
      judge: { you: you.judge, partner: partner.judge },
      hcp: { you: you.hcp, partner: partner.hcp },
      fit: { suit: fitSuit, length: you.len[fitSuit] + partner.len[fitSuit] },
    };
    robotScores.set(`${id}:${this.boardNum}`, this.recap.robotScore);
    this.log.push({ deal_id: id, board_num: this.boardNum, score: mine.score, par: par.score, diff: mine.score - par.score });
    this.save();
    try {
      this.onRecap?.(this.recap, { dealId: id, boardNum: this.boardNum, calls: $state.snapshot(this.calls) as CallRecord[] });
    } catch {
      // Sharing never stops the training.
    }
  }
}
