// Port of bridge/auction.py, bridge/trick.py and the rotations in game.py.
import {
  LEVELS, STRAINS, SUITS, bidIndex, parseBid, value,
  type Card, type Seat, type Side, type Strain, type Suit, type Vulnerability,
} from './card';
import { checkRuleset, forcedDouble, highestWins, type Ruleset } from './rulesets';

export const PLAYERS: readonly Seat[] = ['North', 'East', 'South', 'West'];
export const PARTNERS: Record<Seat, Seat> = {
  North: 'South', South: 'North', East: 'West', West: 'East',
};
export const PARTNERSHIP: Record<Seat, Side> = {
  North: 'N/S', South: 'N/S', East: 'E/W', West: 'E/W',
};

/** The longest alert, the robots' own limit: it has to fit a tooltip. */
export const ALERT_MAX = 70;

/** An alert a person wrote (typed, or imported from LIN) as one line of plain
 *  text. Svelte escapes it on the page; LIN export handles the `|` separator
 *  itself. Port of bridge.auction.clean_alert. */
export function cleanAlert(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ALERT_MAX);
}

export const DEALER_ROTATION: readonly Seat[] = ['North', 'East', 'South', 'West'];
export const VUL_ROTATION: readonly Vulnerability[] = [
  'None', 'N/S', 'E/W', 'Both',
  'N/S', 'E/W', 'Both', 'None',
  'E/W', 'Both', 'None', 'N/S',
  'Both', 'None', 'N/S', 'E/W',
];

export type Doubled = 'None' | 'X' | 'XX';
export type CallRecord = [Seat, string];

export interface Contract {
  level: number;
  strain: Strain;
  declarer: Seat;
  dummy: Seat;
  leader: Seat;
  tricks_needed: number;
  trump: Suit | 'NT';
  doubled: Doubled;
  vulnerability: Vulnerability;
  side: Side;
}

export function clockwiseFrom(player: Seat): Seat[] {
  const start = PLAYERS.indexOf(player);
  return [0, 1, 2, 3].map((i) => PLAYERS[(start + i) % 4]);
}

export function otherSide(side: Side): Side {
  return side === 'N/S' ? 'E/W' : 'N/S';
}

export class AuctionState {
  calls: CallRecord[] = [];
  highestBid: [number, Strain, Seat] | null = null;
  doubled: Doubled = 'None';
  isComplete = false;
  passedOut = false;

  /** bridge/rulesets: under BELT the auction cannot end undoubled. */
  readonly ruleset: Ruleset;

  constructor(
    readonly dealer: Seat = 'North',
    readonly vulnerability: Vulnerability = 'None',
    ruleset: string | null = null,
  ) {
    this.ruleset = checkRuleset(ruleset);
  }

  currentPlayer(): Seat {
    return PLAYERS[(PLAYERS.indexOf(this.dealer) + this.calls.length) % 4];
  }

  /** The last `legalCalls` and the call count it was for: the robots ask it
   *  many times a call (a sampled penalty-double check asks it 4,000 times). */
  private legalMemo: [number, string[]] | null = null;

  legalCalls(): string[] {
    const memo = this.legalMemo;
    if (memo !== null && memo[0] === this.calls.length) return [...memo[1]];
    const calls = this.findLegalCalls();
    this.legalMemo = [this.calls.length, calls];
    return [...calls];
  }

  private findLegalCalls(): string[] {
    if (this.isComplete) return [];
    const calls = this.mustBelt() ? [] : ['Pass'];
    const side = PARTNERSHIP[this.currentPlayer()];
    if (this.highestBid && this.doubled === 'None' && PARTNERSHIP[this.highestBid[2]] !== side) {
      calls.push('X');
    }
    if (this.highestBid && this.doubled === 'X' && PARTNERSHIP[this.highestBid[2]] === side) {
      calls.push('XX');
    }
    const min = this.highestBid ? bidIndex(this.highestBid[0], this.highestBid[1]) : -1;
    for (const lvl of LEVELS) {
      for (const strain of STRAINS) {
        if (bidIndex(lvl, strain) > min) calls.push(`${lvl}${strain}`);
      }
    }
    return calls;
  }

  /** BELT: the seat to call would pass out an undoubled bid, so it may not
   *  pass -- it doubles ("belt it") or bids on ("buy it"). That seat is
   *  always an opponent of the bidder: two passes followed the bid. */
  mustBelt(): boolean {
    const n = this.calls.length;
    return forcedDouble(this.ruleset) && !this.isComplete && this.highestBid !== null
      && this.doubled === 'None' && n >= 3
      && this.calls[n - 1][1] === 'Pass' && this.calls[n - 2][1] === 'Pass'
      && parseBid(this.calls[n - 3][1]) !== null;
  }

  applyCall(player: Seat, call: string): void {
    if (this.isComplete) throw new Error('Auction is already complete');
    if (player !== this.currentPlayer()) {
      throw new Error(`Not ${player}'s turn to bid (expected ${this.currentPlayer()})`);
    }
    if (!this.legalCalls().includes(call)) throw new Error(`Illegal call '${call}' for ${player}`);

    this.calls.push([player, call]);
    this.legalMemo = null;
    const n = this.calls.length;
    if (call === 'Pass') {
      if (n === 4 && this.calls.every(([, c]) => c === 'Pass')) {
        this.isComplete = true;
        this.passedOut = true;
      } else if (n >= 4 && this.calls.slice(-3).every(([, c]) => c === 'Pass')) {
        this.isComplete = true;
      }
    } else if (call === 'X' || call === 'XX') {
      this.doubled = call;
    } else {
      const parsed = parseBid(call);
      if (parsed) {
        this.highestBid = [parsed[0], parsed[1], player];
        this.doubled = 'None';
      }
    }
  }

  /** A fresh copy of the first `n` calls (all of them by default), under the
   *  default ruleset: the bidding system knows only the calls. */
  replay(n?: number): AuctionState {
    const a = new AuctionState(this.dealer, this.vulnerability);
    for (const [who, call] of this.calls.slice(0, n)) a.applyCall(who, call);
    return a;
  }

  getContract(): Contract | null {
    if (!this.isComplete || this.passedOut || !this.highestBid) return null;
    const [level, strain, winningBidder] = this.highestBid;
    const side = PARTNERSHIP[winningBidder];
    let declarer: Seat | null = null;
    for (const [p, call] of this.calls) {
      const parsed = parseBid(call);
      if (parsed && parsed[1] === strain && PARTNERSHIP[p] === side) {
        declarer = p;
        break;
      }
    }
    declarer ??= winningBidder;
    return {
      level, strain, declarer,
      dummy: PARTNERS[declarer],
      leader: clockwiseFrom(declarer)[1],
      tricks_needed: 6 + level,
      trump: strain === 'NT' ? 'NT' : strain,
      doubled: this.doubled,
      vulnerability: this.vulnerability,
      side,
    };
  }
}

/** Answers about each auction, and how many calls it had when they were made. */
const KEPT = new WeakMap<AuctionState, { calls: number; answers: Map<string, unknown> }>();

/** `work()`, done once for this `question` while the auction stands. The
 *  robots ask about one auction with thousands of hands (does a double here
 *  mean something already, what would each call show, which layouts fit the
 *  bidding), so what only the calls decide is worked out once. The answer is
 *  shared: nobody may change it. */
export function kept<T>(auction: AuctionState, question: string, work: () => T): T {
  let known = KEPT.get(auction);
  if (known === undefined || known.calls !== auction.calls.length) {
    KEPT.set(auction, known = { calls: auction.calls.length, answers: new Map() });
  }
  if (known.answers.has(question)) return known.answers.get(question) as T;
  const answer = work();
  known.answers.set(question, answer);
  return answer;
}

// ── Trick rules (bridge/trick.py) ────────────────────────────────────────────

export type Play<P extends string = Seat> = [P, Card];

export function legalPlays(hand: Card[], ledSuit: Suit | null): Card[] {
  if (ledSuit === null) return [...hand];
  const inSuit = hand.filter((c) => c.suit === ledSuit);
  return inSuit.length ? inSuit : [...hand];
}

/** The second-highest card of the winning suit takes the trick; a lone card
 *  of that suit wins outright. Trump wins if any was played, else the led suit.
 *  Under BELT (`ruleset`) the highest card of the winning suit wins. */
export function resolveTrick<P extends string>(trick: Play<P>[], trump: string | null,
                                               ruleset: string | null = null): P {
  const led = trick[0][1].suit;
  const isTrump = (SUITS as readonly string[]).includes(trump ?? '');
  const winningSuit = isTrump && trick.some(([, c]) => c.suit === trump) ? trump : led;
  // Array.sort is stable, like Python's sorted(reverse=True).
  const suitPlays = trick
    .filter(([, c]) => c.suit === winningSuit)
    .sort((a, b) => value(b[1]) - value(a[1]));
  if (highestWins(ruleset)) return suitPlays[0][0];
  return suitPlays[Math.min(1, suitPlays.length - 1)][0];
}
