// What the table shows, worked out once from the game for both layouts:
// whose turn it is, which hands are face up, how each seat is labelled, and
// the last-trick peek. The phone and desktop views only draw it differently.
//
// It reads a `TableSource`: the solo `Game`, or `RemoteTable` at a
// multiplayer table. Every seat is placed from `mySeat`, so you are always at
// the bottom, partner across, the opponents left and right.
import type { Card, Seat, Side, Suit, Vulnerability } from './engine/card';
import { legalPlays, type AuctionState, type CallRecord, type Contract, type Play } from './engine/auction';
import { evalHandSh, hcp } from './engine/ai';
import type { TrickLog } from './engine/challenge';
import type { ScoreResult } from './engine/scoring';
import type { ChallengeLogEntry, ChallengeResult, Phase } from './game.svelte';
import type { HistoryRecord } from './saves';
import type { ScoreLine } from './table/protocol';
import { otherSideOf, partnerOf, seatAt, sideOf } from './seats';
import { settings } from './settings.svelte';
import { GAME_CHIPS } from './engine/rulesets';
import { CLAIM_MAX_LEFT, type ClaimPosition } from './claim';
import { highestWins, type Ruleset } from './engine/rulesets';

export const SEATS: Seat[] = ['North', 'East', 'South', 'West'];

/** A table the views can draw and play at: the solo game or a remote one. */
/** The running score of a multiplayer table, as the result screen shows it. */
export interface TableScore {
  rows: ScoreLine[];
  /** Who plays each side now, as "You & Ann". */
  names: Record<Side, string>;
  isHost: boolean;
}

export interface TableSource {
  readonly mySeat: Seat;
  /** The multiplayer table's id; undefined for solo play. */
  readonly tableId?: string;
  /** A multiplayer table's running score (MP12); absent in solo play. */
  readonly tableScore?: TableScore | null;
  /** The host starts a new match (multiplayer only). */
  rematch?(game?: Ruleset): void;
  readonly boardNum: number;
  /** The game's rules; absent means second highest. */
  readonly ruleset?: Ruleset;
  readonly dealer: Seat;
  readonly vulnerability: Vulnerability;
  /** The cards you can see in each hand; a hidden hand is empty. */
  readonly hands: Record<Seat, Card[]>;
  readonly calls: CallRecord[];
  readonly alerts: Record<number, string>;
  readonly liveAlerts: Record<number, string>;
  readonly phase: Phase;
  readonly contract: Contract | null;
  readonly trick: Play[];
  readonly trickNum: number;
  readonly tricksTaken: Record<Side, number>;
  readonly trickWinner: Seat | null;
  readonly tricksLog: TrickLog[];
  readonly result: ScoreResult | null;
  readonly challenge: ChallengeResult | null;
  readonly challengeId: number | null;
  readonly auction: AuctionState;
  readonly trump: string | null;
  readonly gameOver: boolean;
  readonly boardOver: boolean;
  readonly history: HistoryRecord[];
  readonly challengeLog: ChallengeLogEntry[];
  readonly passedOutCount: number;
  /** Solo only: a robot's call or card threw and the board stopped (E11). */
  readonly robotError?: string | null;
  /** The error came while grading a finished Challenge board. */
  readonly robotErrorGrading?: boolean;
  robotErrorDetails?(): Record<string, unknown>;
  whoseTurn(): Seat | null;
  cardCount(p: Seat): number;
  humanBids(call: string, alert?: string): void;
  humanPlays(player: Seat, c: Card): void;
  startPlay(): void;
  nextTrick(): void;
  newBoard(): void;
  /** Take back your last call (and the robots' calls after it). Solo play
   *  only, and only while the auction can still change: not in Challenge. */
  readonly canUndo?: boolean;
  undoBid?(): void;
  /** A person's name in the seat, at a multiplayer table; null for a robot. */
  playerName?(p: Seat): string | null;
  /** Declarer claims this many of the tricks left, once claim.ts says the
   *  claim holds. Ends the board. */
  claim?(tricks: number): void;
}

/** Vulnerability from your side of the table. */
export function vulText(v: Vulnerability, me: Seat): string {
  if (v === 'None') return 'nobody vulnerable';
  if (v === 'Both') return 'both vulnerable';
  return v === sideOf(me) ? "you're vulnerable" : "they're vulnerable";
}

/** Vulnerability as South sees it (solo play). */
export const VUL_TEXT: Record<Vulnerability, string> = {
  None: vulText('None', 'South'), Both: vulText('Both', 'South'),
  'N/S': vulText('N/S', 'South'), 'E/W': vulText('E/W', 'South'),
};

/** How long a finished trick stays on the felt with fast play on. */
const FAST_PLAY_MS = 1200;

export class TableModel {
  readonly #game: () => TableSource;
  /** `game` is read through a function so a component's prop stays live. */
  constructor(game: () => TableSource) {
    this.#game = game;
  }
  get game(): TableSource {
    return this.#game();
  }

  /** You, partner and the opponents, by where they sit. */
  me = $derived(this.game.mySeat);
  partner = $derived(partnerOf(this.me));
  left = $derived(seatAt(this.me, 'left'));
  right = $derived(seatAt(this.me, 'right'));
  mySide = $derived<Side>(sideOf(this.me));
  theirSide = $derived<Side>(otherSideOf(this.me));

  auction = $derived(this.game.auction);
  contract = $derived(this.game.contract);
  bidding = $derived(this.game.phase === 'bidding' || this.game.phase === 'auction_done');
  /** The trick on the felt: once it's over, still the one just finished. */
  displayNum = $derived(this.game.phase === 'trick_done' ? this.game.trickNum - 1 : this.game.trickNum);
  who = $derived(this.game.whoseTurn());
  led = $derived(this.game.trick.length ? this.game.trick[0][1].suit : null);
  // Hands keep the fixed S-H-D-C order unless the player asked for trump first.
  displayTrump = $derived(settings.trumpFirst ? this.game.trump : null);
  counts = $derived(Object.fromEntries(SEATS.map((p) => [p, this.game.cardCount(p)])) as Record<Seat, number>);
  usVul = $derived(this.game.vulnerability === this.mySide || this.game.vulnerability === 'Both');
  /** "you're vulnerable", "they're vulnerable", ... from your side. */
  vul = $derived(vulText(this.game.vulnerability, this.me));

  /** The dummy goes down once the opening lead is made: the leader leads blind. */
  // Reactive fields only: `game.played` is a plain array, so a derived that
  // read it would stay true into the next board and expose dummy before the lead.
  dummyDown = $derived(this.game.trickNum > 1 || this.game.trick.length > 0);
  /** The dummy, face up once the lead is made; null before then, and when
   *  the dummy is you (your hand is always at the bottom). */
  faceDummy = $derived(this.contract && this.dummyDown && this.contract.dummy !== this.me ? this.contract.dummy : null);
  /** Partner as dummy sits above the felt, across from you. */
  topSeat = $derived(this.faceDummy === this.partner ? this.partner : null);
  /** An opponent's dummy sits on its own side of the felt, so the table
   *  reads the way it does in real life. Never yours to play: when you
   *  declare, the dummy is partner. */
  sideDummy = $derived(this.faceDummy === this.left || this.faceDummy === this.right ? this.faceDummy : null);

  /** Dummy's trumps go on declarer's left, as at a real table, whatever the
   *  trump-first setting (notrump keeps the fixed order). Declarer's left is
   *  the top row of a dummy on your right, the bottom row of one on your
   *  left, the left end of partner's dummy across, and the right end of
   *  yours when you are dummy. */
  dummyTrump = $derived(this.game.trump);
  /** You are dummy: your own hand is the one laid out for declarer. */
  meDummy = $derived(this.dummyDown && this.contract?.dummy === this.me);
  /** You declare: your hand matches dummy's order, trumps on the left. */
  meDeclarer = $derived(this.dummyDown && this.contract?.declarer === this.me);
  /** The trump to sort your own hand by, and whether it goes at the end. */
  myTrump = $derived(this.meDummy || this.meDeclarer ? this.dummyTrump : this.displayTrump);

  labels = $derived(Object.fromEntries(SEATS.map((p) => [p, this.seatLabel(p)])) as Record<Seat, string>);

  /** A finished trick on the felt that you won: the seat you lead from
   *  next. Playing a card from it clears the trick and leads at once, with
   *  no "Next trick" between. Null otherwise. */
  leadNext = $derived.by((): Seat | null => {
    const g = this.game;
    const c = this.contract;
    const w = g.trickWinner;
    if (g.phase !== 'trick_done' || g.gameOver || !c || !w) return null;
    if (w === this.me && c.declarer !== this.partner) return w;
    if (w === this.partner && c.declarer === this.me) return w;
    return null;
  });

  /** The "Next trick" button: after every finished trick, except one you
   *  won when "Always show Next trick" is off (you just lead). Leading a
   *  card works either way. */
  showNext = $derived(this.game.phase === 'trick_done' && (!this.leadNext || settings.alwaysNext));

  /** The seat you would lead from if you claimed now: you declare, and it's
   *  your lead, from your hand or dummy's. Null when you can't claim. */
  claimFrom = $derived.by((): Seat | null => {
    const g = this.game;
    if (!g.claim || this.contract?.declarer !== this.me || g.gameOver) return null;
    if (13 - g.tricksLog.length > CLAIM_MAX_LEFT) return null;
    if (this.leadNext) return this.leadNext;
    return g.phase === 'playing' && !g.trick.length && (this.who === this.me || this.who === this.partner) ? this.who : null;
  });
  /** Tricks still to play. */
  tricksLeft = $derived(13 - this.game.tricksLog.length);

  /** What the claim check needs: only cards declarer can see. */
  claimPosition(): ClaimPosition | null {
    const c = this.contract;
    const from = this.claimFrom;
    if (!c || !from) return null;
    return {
      hands: { [this.me]: $state.snapshot(this.game.hands[this.me]), [this.partner]: $state.snapshot(this.game.hands[this.partner]) },
      side: c.side,
      trump: c.strain,
      plays: $state.snapshot(this.game.tricksLog.flatMap((t) => t.plays)) as Play[],
      leader: from,
      highest: highestWins(this.game.ruleset),
    };
  }

  /** Whether a seat's cards can be tapped now. */
  canPlay(p: Seat): boolean {
    return this.who === p || this.leadNext === p;
  }

  /** Legal cards for a seat the player is about to play from; none otherwise. */
  legalFor(p: Seat) {
    if (this.leadNext === p) return this.game.hands[p];
    return this.who === p ? legalPlays(this.game.hands[p], this.led) : [];
  }

  /** Play a card, first clearing a finished trick when it's your lead. */
  play(p: Seat, c: Card): void {
    if (this.leadNext === p) this.game.nextTrick();
    this.game.humanPlays(p, c);
  }

  /** The seat as players call it: a person's name at a multiplayer table,
   *  else the compass point. */
  name(p: Seat): string {
    return this.game.playerName?.(p) ?? p;
  }

  private seatLabel(p: Seat): string {
    const c = this.contract;
    if (p === this.me) return c?.dummy === p ? 'You · dummy' : 'You';
    if (c?.dummy === p) return `${this.name(p)} · dummy`;
    if (c?.declarer === p) return `${this.name(p)} · declarer`;
    return p === this.partner ? `${this.name(p)} · partner` : this.name(p);
  }

  /** "West deals", or at a multiplayer table "Sam deals" and "You deal".
   *  (Solo play keeps the compass point: "South deals".) */
  get dealsText(): string {
    const d = this.game.dealer;
    return this.game.playerName && d === this.me ? 'You deal' : `${this.name(d)} deals`;
  }

  /** "you" for your own seat, else the seat. */
  by(p: Seat): string {
    return p === this.me ? 'you' : this.name(p);
  }

  /** Your hand's strength while you bid: HCP, this variant's own valuation
   *  (one decimal) and shape, in suit order ♠-♥-♦-♣. Null once a card has
   *  been played. */
  strength = $derived.by(() => {
    const h = this.game.hands[this.me];
    if (h.length !== 13) return null;
    const ev = evalHandSh(h);
    const len = (s: Suit) => h.filter((c) => c.suit === s).length;
    const shape = (['S', 'H', 'D', 'C'] as const).map(len).join('-');
    return { hcp: hcp(h), value: ev.total_pts.toFixed(1), shape };
  });

  /** Buy it or belt it: the bid you may not pass, while it's your call. */
  beltBid = $derived.by((): string | null => {
    const a = this.game.auction;
    if (!a.mustBelt() || a.currentPlayer() !== this.me || !a.highestBid) return null;
    return `${a.highestBid[0]}${a.highestBid[1]}`;
  });

  /** The highest card wins (Buy it or belt it). */
  get belt(): boolean {
    return highestWins(this.game.ruleset);
  }

  /** The chip by the board's title, for a game other than second highest. */
  get chip(): string | null {
    return GAME_CHIPS[this.game.ruleset ?? 'second_highest'] ?? null;
  }

  // ── Last trick ─────────────────────────────────────────────────────────────
  // A peek belongs to the moment it was asked for: as soon as a card is played
  // or the trick moves on, the key changes and the felt shows the live trick
  // again, with no effect needed to reset it.
  lastTrick = $derived(this.game.phase === 'playing' ? this.game.tricksLog.at(-1) ?? null : null);
  private momentKey = $derived(`${this.game.boardNum}:${this.game.trickNum}:${this.game.trick.length}`);
  private peekKey = $state<string | null>(null);
  peeking = $derived(this.lastTrick !== null && this.peekKey === this.momentKey);

  togglePeek(): void {
    this.peekKey = this.peeking ? null : this.momentKey;
  }
}

/** Fast play: move on to the next trick by itself. Call while a component
 *  is being set up; the timer stops with the component. */
export function useFastPlay(getGame: () => TableSource): void {
  $effect(() => {
    const game = getGame();
    if (game.phase !== 'trick_done' || !settings.fastPlay) return;
    const timer = setTimeout(() => game.nextTrick(), FAST_PLAY_MS);
    return () => clearTimeout(timer);
  });
}
