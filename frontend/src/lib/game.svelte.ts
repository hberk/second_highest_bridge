// The table's state machine (first ported from the retired Streamlit app's session state).
//
// State is plain reactive data. The auction is not stored as an object: it is
// rebuilt from `calls` whenever it is read, so there is only one source of
// truth and nothing to keep in sync.
import { RANKS, SUITS, cardKey, deal, removeCard, sameCard, type Card, type Seat, type Side, type Vulnerability } from './engine/card';
import {
  ALERT_MAX, AuctionState, DEALER_ROTATION, PARTNERSHIP, PLAYERS, VUL_ROTATION, cleanAlert, clockwiseFrom, legalPlays, resolveTrick,
  type CallRecord, type Contract, type Play,
} from './engine/auction';
import { shownLengths, visibleHands } from './engine/ai';
import { FORCED_ALERT, forcedDoubles, robotBidExplained, robotPlay } from './engine/belt';
import { DEFAULT_RULESET, checkRuleset, forcedDouble, rulesetField, type Ruleset } from './engine/rulesets';
import { scoreContract, type ScoreResult } from './engine/scoring';
import * as challenge from './engine/challenge';
import type { Grade, RobotTable, TrickLog } from './engine/challenge';
import {
  SAVE_KEY, SAVE_VERSION, askPersistence, boardKey, browserStorage, clearGames, loadGames, mergeGames, newerSave, saveGames,
  type ChallengeLogEntry, type HistoryRecord, type SavedGames,
} from './saves';
import { liveAlerts as liveAlertsFor, robotReadings, robotShown, type Readings } from './alerts';
import { partnerOf } from './seats';

export type Phase = 'bidding' | 'auction_done' | 'playing' | 'trick_done' | 'done';

export type { ChallengeLogEntry, HistoryRecord };

export interface ChallengeResult {
  deal_id: number;
  board_num: number;
  you: Grade;
  robot: Grade;
  your_contract: Contract | null;
  robot_contract: Contract | null;
  robot_record: HistoryRecord;
  /** Your board when it passed out, so the review has both sides to show. */
  your_record?: HistoryRecord;
  margin: number;
}

export { ALERT_MAX, cleanAlert };

/** A logged challenge board against today's par. Par was once N/S's best
 *  contract alone; scores and play losses stand, so only the auction's share
 *  is worked out again: par - actual = bidding_loss + play_loss. */
function repriced(e: ChallengeLogEntry): ChallengeLogEntry {
  const rules = e.ruleset ?? null;
  if (!challenge.dealIds(rules).includes(e.deal_id) || e.board_num < 1) return e;
  const par = challenge.par(e.deal_id, 'N/S', VUL_ROTATION[(e.board_num - 1) % 16], rules).score;
  return { ...e, your_bidding_loss: par - e.you - e.your_play_loss,
    robot_bidding_loss: par - e.robot - e.robot_play_loss };
}

/** The saved games, logged boards repriced, so a save merges like with like. */
function loadRepriced(storage: Storage | null): SavedGames | null {
  const saved = loadGames(storage);
  return saved && { ...saved, challengeLog: saved.challengeLog.map(repriced) };
}

/** The board being played, kept in the browser after every step, so a
 *  reload, or a phone closing the home-screen app, comes back to it instead
 *  of a new deal. Finished boards live in the saved games (saves.ts); this
 *  holds only the one in play, and goes once it is over. */
export const LIVE_KEY = 'shb-live-board-v1';
/** The board in play's format: a change bumps it, as SAVE_VERSION. A board
 *  of another version is dropped, never migrated: it is one board. */
export const LIVE_VERSION = 1;
/** The last few robot errors on this device (E11), newest last: what "Copy
 *  the details" copies, kept so a bug seen once can still be reported. */
export const ROBOT_ERRORS_KEY = 'shb-robot-errors-v1';
const ROBOT_ERRORS_KEPT = 5;

interface LiveBoard {
  version: typeof LIVE_VERSION;
  boardNum: number;
  challengeId: number | null;
  hands: Record<Seat, Card[]>;
  calls: CallRecord[];
  alerts: Record<number, string>;
  phase: Phase;
  /** The finished tricks' plays, in order. */
  tricks: Play[][];
  /** The trick on the table, while it is being played. */
  trick: Play[];
  /** The game's rules; left out (second highest) on boards saved before Belt. */
  ruleset?: Ruleset;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const asCard = (v: unknown): Card => {
  if (!isObj(v) || !SUITS.includes(v.suit as never) || !RANKS.includes(v.rank as string)) throw new Error('card');
  return { suit: v.suit, rank: v.rank } as Card;
};
const asPlays = (v: unknown): Play[] => {
  if (!Array.isArray(v)) throw new Error('plays');
  return v.map((p) => {
    if (!Array.isArray(p) || p.length !== 2 || !PLAYERS.includes(p[0])) throw new Error('play');
    return [p[0] as Seat, asCard(p[1])] as Play;
  });
};

const copyHands = (h: Record<Seat, Card[]>) =>
  Object.fromEntries(Object.entries(h).map(([s, cs]) => [s, [...cs]])) as Record<Seat, Card[]>;

/** A challenge log entry is of this game: entries before Belt are second highest. */
export const sameGame = (e: ChallengeLogEntry, ruleset: Ruleset): boolean =>
  (e.ruleset ?? DEFAULT_RULESET) === ruleset;

export function asHistoryRecord(table: RobotTable, boardNum: number, label: string): HistoryRecord {
  return {
    board_num: boardNum,
    ...(table.ruleset ? { ruleset: table.ruleset } : {}),
    label,
    dealer: table.dealer,
    vulnerability: table.vulnerability,
    initial_hands: table.initial_hands,
    auction_calls: table.calls,
    bid_alerts: table.alerts,
    contract: table.contract,
    passed_out: table.contract === null,
    tricks_log: table.tricks_log,
    tricks_taken: table.tricks_taken,
    result: table.result,
  };
}

export class Game {
  /** The seat the player sits in. South in the app; the tests seat the
   *  player anywhere, so every view is checked from all four seats. */
  readonly mySeat: Seat;
  boardNum = $state(0);
  dealer = $state<Seat>('North');
  vulnerability = $state<Vulnerability>('None');
  initialHands = $state.raw<Record<Seat, Card[]>>({ North: [], East: [], South: [], West: [] });
  hands = $state<Record<Seat, Card[]>>({ North: [], East: [], South: [], West: [] });
  calls = $state<CallRecord[]>([]);
  alerts = $state<Record<number, string>>({});
  phase = $state<Phase>('bidding');
  contract = $state.raw<Contract | null>(null);
  order = $state<Seat[]>([]);
  trick = $state<Play[]>([]);
  trickNum = $state(1);
  tricksTaken = $state<Record<Side, number>>({ 'N/S': 0, 'E/W': 0 });
  trickWinner = $state<Seat | null>(null);
  played: Card[] = [];
  tricksLog = $state<TrickLog[]>([]);
  result = $state.raw<ScoreResult | null>(null);
  challengeId = $state<number | null>(null);
  /** The rules of the board in play (engine/rulesets.ts). */
  ruleset = $state<Ruleset>(DEFAULT_RULESET);
  /** The game picked on Home: the next board, solo or challenge, is dealt under it. */
  nextRuleset: Ruleset = DEFAULT_RULESET;
  challenge = $state.raw<ChallengeResult | null>(null);
  history = $state<HistoryRecord[]>([]);
  challengeLog = $state<ChallengeLogEntry[]>([]);
  /** Boards that passed out. They're in `history` too, but the session score
   *  reads only played boards from it (contract and result), so it counts
   *  pass-outs from here. */
  passedOutCount = $state(0);
  /** A newer release saved on this device since this page loaded (another
   *  tab, after a deploy): this page stops saving, so it never writes over
   *  that save, and the app says to reload (REQUIREMENTS E9). */
  outdated = $state(false);
  /** A robot's call or card threw on this board (REQUIREMENTS E11): the board
   *  stops with a message and a new one can be dealt, rather than the table
   *  waiting for ever on a robot that will never move. Null while all is well. */
  robotError = $state<string | null>(null);
  /** The robot error came while grading a Challenge board against the
   *  robots' table: the board itself is finished and in History. */
  robotErrorGrading = $state(false);
  /** The seat whose robot threw (null while grading), as kept on the device. */
  private robotErrorSeat: Seat | null = null;
  /** This board's Challenge grade, once gradeChallenge has logged it. */
  private boardGrade: ChallengeLogEntry | null = null;
  /** passedOutCount as last read from or written to storage, so a save adds
   *  only this tab's new pass-outs to what another tab may have counted. */
  private passedOutSynced = 0;
  /** Play the human's card for them when it's the only legal one. A display
   *  preference, set from settings by the app; off by default so tests and
   *  the Python port's behaviour are unchanged unless asked. */
  autoPlayForced = false;
  /** Called once a board is over, played out or passed out, with its record
   *  and, on a challenge board, its grade. App.svelte shares it from here
   *  (share.ts) when Share results is on; nothing here reaches the network. */
  onBoardDone: ((record: HistoryRecord, challenge: ChallengeLogEntry | null) => void) | null = null;

  /** The alerts the table may see while the board is live: robot passes say
   *  WHY they passed, which reads the robot's cards out, and a real table never
   *  alerts a natural pass. The reasons stay in `alerts` for the post-mortem.
   *  The human's own alerts are shown, though: a pass the player chose to
   *  alert (a forcing pass, say) is shown like any other alerted call. */
  liveAlerts = $derived(liveAlertsFor(this.calls, this.alerts, (i) => this.calls[i]?.[0] === this.mySeat));

  auction = $derived.by(() => {
    const a = new AuctionState(this.dealer, this.vulnerability, this.ruleset);
    for (const [p, c] of this.calls) a.applyCall(p, c);
    return a;
  });

  get trump() { return this.contract?.trump ?? null; }
  get gameOver() { return this.result !== null; }
  /** Played out or passed out: nothing more happens on this board. */
  get boardOver() { return this.gameOver || this.auction.passedOut; }
  /** You have called or played on this board and it isn't over: dealing
   *  another would throw it away. */
  get inProgress() {
    return !this.boardOver && (this.calls.some(([p]) => p === this.mySeat) || this.phase !== 'bidding');
  }

  /** Cards left in a seat's hand: what the table shows face down. */
  cardCount(p: Seat): number {
    return this.hands[p].length;
  }

  /** `storage` is where finished boards are kept between visits: the
   *  browser's localStorage by default, null (nothing kept) in Node.
   *  `random` deals the boards and picks challenge deals; tests seed it. */
  constructor(private storage: Storage | null = browserStorage(),
              private random: () => number = Math.random, mySeat: Seat = 'South',
              ruleset: Ruleset = DEFAULT_RULESET) {
    this.mySeat = mySeat;
    this.nextRuleset = ruleset;
    const saved = loadRepriced(storage);
    if (saved) {
      this.boardNum = saved.boardNum;
      this.adopt(saved);
    }
    this.outdated = newerSave(storage, SAVE_KEY, SAVE_VERSION);
    // Another tab saved (or cleared) the games: take its copy, so this tab
    // never writes back a stale one over it. Browsers only; tests pass null.
    if (storage && typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.storageArea !== storage || (e.key !== SAVE_KEY && e.key !== null)) return;
        // A newer release's save: keep showing this tab's boards, and say to reload.
        if (newerSave(storage, SAVE_KEY, SAVE_VERSION)) {
          this.outdated = true;
          return;
        }
        const now = loadRepriced(storage);
        this.adopt(now ?? { history: [], challengeLog: [], passedOut: 0 });
      });
    }
    if (!this.restoreLive()) this.newBoard();
  }

  // ── The board in play, kept between visits ─────────────────────────────────

  /** Keep the board in play, or drop it once it's over. A failed write (storage
   *  full or blocked) is ignored: play never stops for it. */
  private saveLive(): void {
    if (!this.storage) return;
    try {
      // A newer release's board in play (another tab, after a deploy).
      if (newerSave(this.storage, LIVE_KEY, LIVE_VERSION)) {
        this.outdated = true;
        return;
      }
      if (this.boardOver) {
        this.storage.removeItem(LIVE_KEY);
        return;
      }
      const tricks = this.tricksLog.map((t) => t.plays);
      const live: LiveBoard = {
        version: LIVE_VERSION,
        boardNum: this.boardNum,
        challengeId: this.challengeId,
        hands: this.initialHands,
        calls: this.calls,
        alerts: this.alerts,
        phase: this.phase,
        tricks,
        trick: this.phase === 'playing' ? this.trick : [],
        ...rulesetField(this.ruleset),
      };
      this.storage.setItem(LIVE_KEY, JSON.stringify($state.snapshot(live)));
    } catch {
      // Nothing kept: a reload deals a new board, as before.
    }
  }

  /** Take back the board in play from the last visit. Every call and card is
   *  checked against the rules and the deal on the way in, so a damaged or
   *  stale save is dropped (a new board is dealt), never trusted. */
  private restoreLive(): boolean {
    if (!this.storage) return false;
    try {
      const raw = this.storage.getItem(LIVE_KEY);
      if (!raw) return false;
      if (this.adoptLive(JSON.parse(raw))) return true;
      // A newer release's board in play (another tab): not this page's to drop.
      if (newerSave(this.storage, LIVE_KEY, LIVE_VERSION)) return false;
    } catch {
      // Damaged: fall through and forget it.
    }
    try { this.storage.removeItem(LIVE_KEY); } catch { /* storage blocked */ }
    return false;
  }

  private adoptLive(v: unknown): boolean {
    if (!isObj(v) || v.version !== LIVE_VERSION) return false;
    const boardNum = v.boardNum;
    // A board numbered at or below the last finished one was finished since
    // (in another tab, say): it's history now.
    if (!Number.isInteger(boardNum) || (boardNum as number) <= this.boardNum) return false;
    const n = boardNum as number;
    const dealer = DEALER_ROTATION[(n - 1) % 4];
    const vul = VUL_ROTATION[(n - 1) % 16];
    const ruleset = checkRuleset(v.ruleset as string | undefined);

    // The deal: 52 different cards, 13 a hand.
    if (!isObj(v.hands)) return false;
    const hands = Object.fromEntries(PLAYERS.map((p) => {
      const h = (v.hands as Record<string, unknown>)[p];
      if (!Array.isArray(h) || h.length !== 13) throw new Error('hand');
      return [p, h.map(asCard)];
    })) as Record<Seat, Card[]>;
    if (new Set(PLAYERS.flatMap((p) => hands[p].map(cardKey))).size !== 52) return false;

    // A challenge board: still unplayed, and the library's own cards.
    const dealId = v.challengeId ?? null;
    if (dealId !== null) {
      if (!Number.isInteger(dealId) || !challenge.dealIds(ruleset).includes(dealId as number)) return false;
      if (this.challengeLog.some((e) => e.deal_id === dealId && sameGame(e, ruleset))) return false;
      const lib = challenge.handsFor(dealId as number, ruleset);
      if (PLAYERS.some((p) => lib[p].map(cardKey).sort().join() !== hands[p].map(cardKey).sort().join())) return false;
    }

    // The auction, call by call by the rules (applyCall throws on a wrong one).
    if (!Array.isArray(v.calls)) return false;
    const auction = new AuctionState(dealer, vul, ruleset);
    const calls: CallRecord[] = v.calls.map((c) => {
      if (!Array.isArray(c) || c.length !== 2 || typeof c[1] !== 'string') throw new Error('call');
      auction.applyCall(c[0], c[1]);
      return [c[0] as Seat, c[1]] as CallRecord;
    });
    if (auction.passedOut) return false;
    if (!isObj(v.alerts)) return false;
    const alerts: Record<number, string> = {};
    for (const [k, a] of Object.entries(v.alerts)) {
      const i = Number(k);
      if (!Number.isInteger(i) || i < 0 || i >= calls.length || typeof a !== 'string') return false;
      alerts[i] = cleanAlert(a);
    }

    const phase = v.phase as Phase;
    const tricks = Array.isArray(v.tricks) ? v.tricks.map(asPlays) : null;
    const trick = asPlays(v.trick ?? []);
    if (!tricks) return false;
    const contract = auction.isComplete ? auction.getContract() : null;
    if (!contract) {
      if (phase !== 'bidding' || tricks.length || trick.length) return false;
    } else if (phase === 'auction_done') {
      if (tricks.length || trick.length) return false;
    } else if (phase === 'trick_done') {
      if (!tricks.length || trick.length) return false;
    } else if (phase !== 'playing') {
      return false;
    }
    if (tricks.length > 12 || trick.length > 3) return false;

    // The play, card by card: each card in its hand, following suit, in turn.
    const left = copyHands(hands);
    const log: TrickLog[] = [];
    let leader = contract?.leader ?? null;
    const playOut = (plays: Play[], whole: boolean) => {
      const turn = clockwiseFrom(leader!);
      if (whole && plays.length !== 4) throw new Error('trick');
      plays.forEach(([p, c], k) => {
        if (p !== turn[k]) throw new Error('turn');
        const led = k ? plays[0][1].suit : null;
        if (!legalPlays(left[p], led).some((l) => sameCard(l, c))) throw new Error('card');
        removeCard(left[p], c);
      });
    };
    for (const plays of tricks) {
      playOut(plays, true);
      const winner = resolveTrick(plays, contract!.trump, ruleset);
      log.push({ trick_num: log.length + 1, leader: leader!, plays, winner,
        winning_card: plays.find(([p]) => p === winner)![1] });
      leader = winner;
    }
    if (trick.length) playOut(trick, false);

    // All checked: this is the board.
    this.boardNum = n;
    this.dealer = dealer;
    this.vulnerability = vul;
    this.ruleset = ruleset;
    this.initialHands = copyHands(hands);
    this.hands = left;
    this.calls = calls;
    this.alerts = alerts;
    this.challengeId = dealId as number | null;
    this.challenge = null;
    this.result = null;
    this.contract = contract;
    this.tricksLog = log;
    this.tricksTaken = { 'N/S': 0, 'E/W': 0 };
    for (const t of log) this.tricksTaken[PARTNERSHIP[t.winner]] += 1;
    this.trickNum = log.length + 1;
    const last = log[log.length - 1];
    if (phase === 'trick_done') {
      // The last trick is still on the table: it joins `played` on Next trick.
      this.played = log.slice(0, -1).flatMap((t) => t.plays.map(([, c]) => c));
      this.trick = [...last.plays];
      this.trickWinner = last.winner;
      this.order = clockwiseFrom(last.leader);
    } else {
      this.played = log.flatMap((t) => t.plays.map(([, c]) => c));
      this.trick = trick;
      this.trickWinner = last?.winner ?? null;
      this.order = leader ? clockwiseFrom(leader) : [];
    }
    this.phase = phase;
    // Robots whose turn it was carry on (they are deterministic).
    if (phase === 'bidding') this.advanceAuction();
    else if (phase === 'playing') this.advancePlay();
    return true;
  }

  /** Take saved games as this tab's own. The board in play is untouched. */
  private adopt(saved: { history: HistoryRecord[]; challengeLog: ChallengeLogEntry[]; passedOut: number }): void {
    this.history = saved.history;
    this.challengeLog = saved.challengeLog;
    this.passedOutCount = saved.passedOut;
    this.passedOutSynced = saved.passedOut;
  }

  // ── Saved games ────────────────────────────────────────────────────────────

  /** Remember the finished boards. Called whenever one is added; a failed
   *  save (storage full or blocked) is ignored, so play never stops for it. */
  private persist(): void {
    if (!this.storage) return;
    // A newer release saved here since this page loaded (another tab, after a
    // deploy): writing this page's copy would lose its boards. This tab's
    // boards stay in its History until it is reloaded.
    if (newerSave(this.storage, SAVE_KEY, SAVE_VERSION)) {
      this.outdated = true;
      return;
    }
    // Merge with what's stored first: another tab may have saved boards
    // since this one last looked, and writing our copy alone would drop them.
    const merged = mergeGames(loadRepriced(this.storage), {
      version: SAVE_VERSION,
      boardNum: this.boardNum,
      history: $state.snapshot(this.history) as HistoryRecord[],
      challengeLog: $state.snapshot(this.challengeLog) as ChallengeLogEntry[],
      passedOut: this.passedOutCount,
    }, this.passedOutCount - this.passedOutSynced);
    const saved = saveGames(this.storage, merged);
    this.history = merged.history;
    this.challengeLog = merged.challengeLog;
    this.passedOutCount = merged.passedOut;
    // Only a stored pass-out is synced: after a failed save the next one must
    // still add it, or the count drops back when storage frees up.
    if (saved) {
      this.passedOutSynced = merged.passedOut;
      askPersistence();
    }
  }

  /** Boards loaded from LIN join the history (outside the session score, as
   *  `imported`) and are saved with it. A board already here is skipped, so
   *  importing the same file twice adds nothing. Returns how many were added. */
  importBoards(boards: HistoryRecord[]): number {
    const have = new Set(this.history.map(boardKey));
    const added = boards.filter((b) => !have.has(boardKey(b)));
    this.history.push(...added);
    this.persist();
    return added.length;
  }

  /** Forget every saved board on this device. The board in play carries on. */
  clearSaved(): void {
    this.adopt({ history: [], challengeLog: [], passedOut: 0 });
    clearGames(this.storage);
    try { this.storage?.removeItem(ROBOT_ERRORS_KEY); } catch { /* storage blocked */ }
  }

  newBoard(dealId: number | null = null): void {
    const n = this.boardNum + 1;
    this.boardNum = n;
    this.dealer = DEALER_ROTATION[(n - 1) % 4];
    this.vulnerability = VUL_ROTATION[(n - 1) % 16];
    this.ruleset = this.nextRuleset;
    // A challenge board comes from the game's solved library, so every
    // contract it can reach already has an exact trick count.
    const hands = dealId === null ? deal(this.random) : challenge.handsFor(dealId, this.ruleset);
    this.initialHands = copyHands(hands);
    this.hands = hands;
    this.calls = [];
    this.alerts = {};
    this.phase = 'bidding';
    this.contract = null;
    this.order = [];
    this.trick = [];
    this.trickNum = 1;
    this.tricksTaken = { 'N/S': 0, 'E/W': 0 };
    this.trickWinner = null;
    this.played = [];
    this.tricksLog = [];
    this.result = null;
    this.challengeId = dealId;
    this.challenge = null;
    this.robotError = null;
    this.robotErrorGrading = false;
    this.robotErrorSeat = null;
    this.boardGrade = null;
    this.advanceAuction();
    this.saveLive();
  }

  /** A robot threw: stop the board where it is, say so, and keep the error
   *  with the board's cards and calls on this device (the last few). */
  private robotFailed(e: unknown, seat: Seat | null): void {
    const error = String((e as Error)?.stack ?? e).slice(0, 2000);
    this.robotError = error;
    this.robotErrorGrading = seat === null;
    this.robotErrorSeat = seat;
    if (!this.storage) return;
    try {
      const kept = JSON.parse(this.storage.getItem(ROBOT_ERRORS_KEY) ?? '[]');
      const list = Array.isArray(kept) ? kept : [];
      list.push(this.robotErrorDetails(seat));
      this.storage.setItem(ROBOT_ERRORS_KEY, JSON.stringify(list.slice(-ROBOT_ERRORS_KEPT)));
    } catch {
      // Storage full or blocked: the message still shows.
    }
  }

  /** What "Copy the details" copies: enough to replay the board to the error. */
  robotErrorDetails(seat: Seat | null = this.robotErrorSeat): Record<string, unknown> {
    return $state.snapshot({
      error: this.robotError,
      seat,
      board: this.boardNum,
      ...rulesetField(this.ruleset),
      challenge: this.challengeId,
      dealer: this.dealer,
      vulnerability: this.vulnerability,
      hands: this.initialHands,
      calls: this.calls,
      tricks: [...this.tricksLog.map((t) => t.plays), this.trick],
    }) as Record<string, unknown>;
  }

  /** A challenge board of the game picked on Home, one not played yet. */
  dealChallenge(): boolean {
    const rules = this.nextRuleset;
    const done = new Set(this.challengeLog.filter((r) => sameGame(r, rules)).map((r) => r.deal_id));
    const remaining = challenge.dealIds(rules).filter((i) => !done.has(i));
    if (!remaining.length) return false;
    this.newBoard(remaining[Math.floor(this.random() * remaining.length)]);
    return true;
  }

  // ── Auction ────────────────────────────────────────────────────────────────

  private advanceAuction(): void {
    const auction = new AuctionState(this.dealer, this.vulnerability, this.ruleset);
    for (const [p, c] of this.calls) auction.applyCall(p, c);
    while (!auction.isComplete) {
      const who = auction.currentPlayer();
      if (who === this.mySeat) break;
      let call: string, why: string;
      try {
        [call, why] = robotBidExplained(who, this.hands[who], auction, this.robotAlerts());
        auction.applyCall(who, call);   // throws on an illegal call
      } catch (e) {
        this.robotFailed(e, who);
        return;
      }
      this.alerts[auction.calls.length - 1] = why;
      this.calls.push([who, call]);
    }
    if (!auction.isComplete) return;
    if (auction.passedOut) {
      this.passedOutCount += 1;
      // A challenge board is graded even so: passing out scores 0 against
      // whatever the robots made of the same cards.
      this.gradeChallenge();
      // History keeps it too: nothing to replay, but the deal, the auction and
      // its par are still worth a look. The session score counts it by
      // passedOutCount, never from history, so it isn't counted twice.
      this.history.push({
        board_num: this.boardNum,
        ...rulesetField(this.ruleset),
        dealer: this.dealer,
        vulnerability: this.vulnerability,
        initial_hands: this.initialHands,
        auction_calls: $state.snapshot(this.calls) as CallRecord[],
        bid_alerts: { ...this.alerts },
        contract: null,
        passed_out: true,
        tricks_log: [],
        tricks_taken: { 'N/S': 0, 'E/W': 0 },
        result: null,
      });
      this.persist();
      // Shared without the pass reasons, as before.
      this.boardDone({ ...($state.snapshot(this.history[this.history.length - 1]) as HistoryRecord), bid_alerts: {} });
      return;
    }
    const contract = auction.getContract()!;
    this.contract = contract;
    this.order = clockwiseFrom(contract.leader);
    this.phase = 'auction_done';
  }

  private isHumanCall = (i: number): boolean => this.calls[i]?.[0] === this.mySeat;

  /** What a robot bidder reads, by call: the robots' own alerts, and the
   *  human's calls as the robots would mean them, never the self-alerts. */
  private robotAlerts(): Record<number, string> {
    const read = robotReadings(this.dealer, this.vulnerability, this.calls, this.alerts, this.isHumanCall,
      this.gibReadings, this.ruleset);
    // Your forced double shows nothing, as the robots' own does.
    if (forcedDouble(this.ruleset)) for (const i of forcedDoubles(this.auction)) read[i] = FORCED_ALERT;
    return read;
  }

  /** GIB's reading of each human call, by auction (`meanings.gib_alert` in Python). */
  private gibReadings: Readings = new Map();

  /** The lengths the bidding showed, for the robots' play (`alerts.ts`). */
  robotShown() {
    if (!forcedDouble(this.ruleset)) {
      return robotShown(this.dealer, this.vulnerability, this.calls, this.alerts, this.isHumanCall, this.gibReadings,
        this.ruleset);
    }
    return shownLengths(this.calls.map(([p, c]) => [p, c] as [Seat, string]), this.robotAlerts(), this.vulnerability);
  }

  /** `alert` is the player's own explanation of the call, as a self-alert on
   *  BBO. The robots don't read it; it goes into the record and the LIN. */
  humanBids(call: string, alert = ''): void {
    const auction = this.auction;
    if (auction.isComplete || auction.currentPlayer() !== this.mySeat) return;
    if (!auction.legalCalls().includes(call)) return;
    const why = cleanAlert(alert);
    if (why) this.alerts[this.calls.length] = why;
    this.calls.push([this.mySeat, call]);
    this.advanceAuction();
    this.saveLive();
  }

  /** You can take back your last call: solo play while the auction is open
   *  or just won (before "Start play"). Not in Challenge, which is graded
   *  against the robots, and not once the board has passed out. */
  get canUndo(): boolean {
    return this.challengeId === null && !this.auction.passedOut
      && (this.phase === 'bidding' || this.phase === 'auction_done')
      && this.calls.some(([p]) => p === this.mySeat);
  }

  /** Take back your last call and the robots' calls after it; it's your
   *  call again. The robots are deterministic, so the auction up to that
   *  call is the one they made. */
  undoBid(): void {
    if (!this.canUndo) return;
    let i = this.calls.length - 1;
    while (this.calls[i][0] !== this.mySeat) i--;
    this.calls = this.calls.slice(0, i);
    for (const k of Object.keys(this.alerts)) if (Number(k) >= i) delete this.alerts[Number(k)];
    this.contract = null;
    this.order = [];
    this.phase = 'bidding';
    this.advanceAuction();
    this.saveLive();
  }

  // ── Play ───────────────────────────────────────────────────────────────────

  /** You pick your own card, plus partner's when partner is your dummy. When
   *  partner declares, you are dummy and partner's robot plays both hands. */
  isHumanSeat(player: Seat): boolean {
    const declarer = this.contract?.declarer;
    const me = this.mySeat;
    if (player === me) return declarer !== partnerOf(me);
    return player === partnerOf(me) && declarer === me;
  }

  whoseTurn(): Seat | null {
    if (this.phase !== 'playing') return null;
    const done = new Set(this.trick.map(([p]) => p));
    for (const p of this.order) {
      if (!done.has(p)) return this.isHumanSeat(p) ? p : null;
    }
    return null;
  }

  startPlay(): void {
    this.phase = 'playing';
    this.advancePlay();
    this.saveLive();
  }

  humanPlays(player: Seat, c: Card): void {
    if (this.whoseTurn() !== player) return;
    const led = this.trick.length ? this.trick[0][1].suit : null;
    if (!legalPlays(this.hands[player], led).some((l) => sameCard(l, c))) return;
    removeCard(this.hands[player], c);
    this.trick.push([player, c]);
    this.advancePlay();
    this.saveLive();
  }

  /** The human's only legal card, when auto-play is on; otherwise null. */
  private forcedCard(player: Seat): Card | null {
    if (!this.autoPlayForced) return null;
    const led = this.trick.length ? this.trick[0][1].suit : null;
    const legal = legalPlays(this.hands[player], led);
    return legal.length === 1 ? legal[0] : null;
  }

  /** Pick up auto-play after the setting is switched on mid-trick. */
  resumeAutoPlay(): void {
    if (this.phase === 'playing' && this.whoseTurn() !== null) {
      this.advancePlay();
      this.saveLive();
    }
  }

  private advancePlay(): void {
    const contract = this.contract!;
    const done = new Set(this.trick.map(([p]) => p));
    for (const player of this.order) {
      if (done.has(player)) continue;
      if (this.isHumanSeat(player)) {
        const forced = this.forcedCard(player);
        if (!forced) return;
        removeCard(this.hands[player], forced);
        this.trick.push([player, forced]);
        done.add(player);
        continue;
      }
      const hands = $state.snapshot(this.hands) as Record<Seat, Card[]>;
      let c: Card;
      try {
        c = robotPlay(this.ruleset, player, hands[player], $state.snapshot(this.trick) as Play[],
          contract.trump, this.played, visibleHands(player, contract, hands),
          ($state.snapshot(this.tricksLog) as TrickLog[]).map((e) => e.plays), this.robotShown());
      } catch (e) {
        this.robotFailed(e, player);
        return;
      }
      removeCard(this.hands[player], c);
      this.trick.push([player, c]);
      done.add(player);
    }
    this.endTrick();
  }

  /** Declarer claims `tricks` of the tricks left, on lead: the board ends
   *  with them, the rest to the defence. The caller has checked the claim
   *  (claim.ts) against every layout of the defenders' cards. */
  claim(tricks: number): void {
    if (this.phase === 'trick_done' && !this.gameOver) this.nextTrick();
    const c = this.contract;
    if (!c || c.declarer !== this.mySeat || this.phase !== 'playing' || this.trick.length) return;
    const left = 13 - this.tricksLog.length;
    if (!Number.isInteger(tricks) || tricks < 0 || tricks > left) return;
    this.tricksTaken[c.side] += tricks;
    this.tricksTaken[c.side === 'N/S' ? 'E/W' : 'N/S'] += left - tricks;
    this.trickNum = 14;
    this.finishBoard();
    this.phase = 'done';
    this.saveLive();
  }

  private endTrick(): void {
    const trick = $state.snapshot(this.trick) as Play[];
    const winner = resolveTrick(trick, this.trump, this.ruleset);
    this.tricksTaken[PARTNERSHIP[winner]] += 1;
    this.trickWinner = winner;
    this.phase = 'trick_done';
    this.tricksLog.push({
      trick_num: this.trickNum,
      leader: trick[0][0],
      plays: trick,
      winner,
      winning_card: trick.find(([p]) => p === winner)![1],
    });
    this.trickNum += 1;
    if (this.trickNum > 13) this.finishBoard();
  }

  nextTrick(): void {
    if (this.gameOver) {
      this.phase = 'done';
      return;
    }
    this.played.push(...this.trick.map(([, c]) => $state.snapshot(c) as Card));
    this.trick = [];
    this.order = clockwiseFrom(this.trickWinner!);
    this.phase = 'playing';
    this.advancePlay();
    this.saveLive();
  }

  private finishBoard(): void {
    const contract = this.contract!;
    const taken = { ...this.tricksTaken };
    this.result = scoreContract(contract, taken);
    this.gradeChallenge();
    this.history.push({
      board_num: this.boardNum,
      ...rulesetField(this.ruleset),
      dealer: this.dealer,
      vulnerability: this.vulnerability,
      initial_hands: this.initialHands,
      auction_calls: $state.snapshot(this.calls) as CallRecord[],
      bid_alerts: { ...this.alerts },
      contract,
      passed_out: false,
      tricks_log: $state.snapshot(this.tricksLog) as TrickLog[],
      tricks_taken: taken,
      result: this.result,
    });
    this.persist();
    this.boardDone($state.snapshot(this.history[this.history.length - 1]) as HistoryRecord);
  }

  private boardDone(record: HistoryRecord): void {
    const graded = this.boardGrade;
    try {
      this.onBoardDone?.(record, graded && ($state.snapshot(graded) as ChallengeLogEntry));
    } catch {
      // Sharing never stops the game.
    }
  }

  /** Replay this deal with robots in all four seats and compare. Only South's
   *  side is graded: North is a robot in both runs. */
  private gradeChallenge(): void {
    const dealId = this.challengeId;
    if (dealId === null) return;
    const contract = this.contract;   // null when the board passed out
    const vul = this.vulnerability;
    const rules = this.ruleset;
    const mine = challenge.grade(dealId, 'N/S', contract,
      contract ? this.tricksTaken[contract.side] : 0, vul, rules);
    let table: RobotTable;
    try {
      table = challenge.robotTable(dealId, this.dealer, vul, rules);
    } catch (e) {
      this.robotFailed(e, null);
      return;
    }
    const theirs = challenge.grade(dealId, 'N/S', table.contract, table.declarer_tricks, vul, rules);
    this.challenge = {
      deal_id: dealId,
      board_num: this.boardNum,
      you: mine,
      robot: theirs,
      your_contract: contract,
      robot_contract: table.contract,
      robot_record: asHistoryRecord(table, this.boardNum, "Robots' board"),
      your_record: contract ? undefined : {
        board_num: this.boardNum,
        ...rulesetField(this.ruleset),
        dealer: this.dealer,
        vulnerability: vul,
        initial_hands: this.initialHands,
        auction_calls: $state.snapshot(this.calls) as CallRecord[],
        bid_alerts: { ...this.alerts },
        contract: null,
        passed_out: true,
        tricks_log: [],
        tricks_taken: { 'N/S': 0, 'E/W': 0 },
        result: null,
      },
      margin: mine.actual - theirs.actual,
    };
    this.boardGrade = {
      deal_id: dealId,
      ...rulesetField(this.ruleset),
      board_num: this.boardNum,
      you: mine.actual,
      robot: theirs.actual,
      margin: mine.actual - theirs.actual,
      your_bidding_loss: mine.bidding_loss,
      your_play_loss: mine.play_loss,
      robot_bidding_loss: theirs.bidding_loss,
      robot_play_loss: theirs.play_loss,
    };
    this.challengeLog.push(this.boardGrade);
  }
}
