// What a call means, found by asking the robots: the bidding box's first tap.
import { describe, expect, it } from 'vitest';
import { AuctionState } from './engine/auction';
import { aiBidExplained } from './engine/ai';
import { RANKS, SUITS, card, deal, sortHand, type Card, type Seat, type Suit, type Vulnerability } from './engine/card';
import { callMeanings, describeCall, prng, sampleHand } from './meanings';
import { FORCED_ALERT } from './engine/belt';
import { BELT } from './engine/rulesets';

function auctionOf(dealer: Seat, calls: string[], vul: Vulnerability = 'None'): AuctionState {
  const a = new AuctionState(dealer, vul);
  for (const c of calls) a.applyCall(a.currentPlayer(), c);
  return a;
}

/** `sampleHand` written the plain way, sorting all 52: as meanings.py has it. */
function plainSample(rnd: () => number): Card[] {
  const pick = rnd();
  const suit = SUITS[Math.floor(rnd() * 4)];
  const other = SUITS[Math.floor(rnd() * 4)];
  let honour = 1;
  let long: Suit[] = [];
  let boost = 1;
  if (pick < 0.4) { /* uniform */ }
  else if (pick < 0.55) honour = 2.5;
  else if (pick < 0.65) honour = 6;
  else if (pick < 0.8) { long = [suit]; boost = 4; }
  else if (pick < 0.9) { long = [suit, other]; boost = 3; }
  else { long = [suit]; boost = 3; honour = 2.5; }
  const weight = (c: Card) => (['J', 'Q', 'K', 'A'].includes(c.rank) ? honour : 1) * (long.includes(c.suit) ? boost : 1);
  const keyed = SUITS.flatMap((s) => RANKS.map((r) => card(s, r))).map((c) => ({ c, k: Math.pow(rnd(), 1 / weight(c)) }));
  keyed.sort((a, b) => b.k - a.k);
  return sortHand(keyed.slice(0, 13).map((x) => x.c));
}

describe('sampleHand', () => {
  it('deals the hands the plain way deals', () => {
    for (const seed of [1, 2026, 0xffffffff]) {
      const [quick, plain] = [prng(seed), prng(seed)];
      for (let i = 0; i < 2000; i++) expect(sampleHand(quick), `seed ${seed} hand ${i}`).toEqual(plainSample(plain));
    }
  });
});

describe('callMeanings', () => {
  it('reads a negative double the way the robots alert it', () => {
    const m = callMeanings(auctionOf('North', ['1D', '1H'], 'N/S'));
    expect(m.get('X')).toBe('Negative: 4+ ♠, 6+ HCP.');
    expect(describeCall('X', m.get('X'))).toEqual({
      title: 'Negative double',
      tags: ['4+ ♠', '6+ HCP'],
      shows: null,
      plain: expect.stringMatching(/^Not for penalty/),
      known: true,
    });
  });

  it('reads a double of Drury as lead-directing (training board 414)', () => {
    const m = callMeanings(auctionOf('East', ['Pass', 'Pass', '1H', 'Pass', '2C']));
    expect(m.get('X')).toMatch(/^Lead-directing: 5\+ ♣/);
    const d = describeCall('X', m.get('X'));
    expect(d.title).toBe('Lead-directing double');
    expect(d.plain).toMatch(/asks partner to lead it/);
  });

  it('finds the openings, rare ones included', () => {
    const m = callMeanings(auctionOf('South', []));
    expect(m.get('1NT')).toBe('15-17 HCP, balanced.');
    expect(describeCall('2C', m.get('2C')).title).toBe('Strong 2♣');
    expect(describeCall('2H', m.get('2H')).title).toBe('Weak two');
  });

  it('explains the shortness ask the robots answer but never make', () => {
    const m = callMeanings(auctionOf('North', ['1S', 'Pass', '2S', 'Pass', '2NT', 'Pass']));
    expect(m.get('3C')).toBe('Asks where the short suit is. Artificial.');
    const h = callMeanings(auctionOf('North', ['1H', 'Pass', '2H', 'Pass', '2S', 'Pass']));
    expect(h.get('2NT')).toBe('Asks where the short suit is. Artificial.');
  });

  it('reads the same auction the same way every time', () => {
    const a = auctionOf('North', ['1NT', 'Pass']);
    expect([...callMeanings(a)]).toEqual([...callMeanings(a)]);
  });

  it('leaves the auction it was given alone', () => {
    const a = auctionOf('North', ['1S', '2H']);
    callMeanings(a);
    expect(a.calls.map(([, c]) => c)).toEqual(['1S', '2H']);
    expect(a.currentPlayer()).toBe('South');
  });

  it("agrees with the robots' own alert whenever it found the call", () => {
    // Real robot auctions: at every robot bid, the sampled meaning of the call
    // it made must be the alert it gave. A rare call the sample missed is
    // allowed, but not often.
    let s = 11;
    const rnd = () => ((s = (s * 1103515245 + 12345) % 2147483648) / 2147483648);
    let asked = 0;
    let missed = 0;
    for (let g = 0; g < 12; g++) {
      const hands = deal(rnd);
      const a = new AuctionState((['North', 'East', 'South', 'West'] as const)[g % 4], 'None');
      while (!a.isComplete && a.calls.length < 40) {
        const who = a.currentPlayer();
        const [call, why] = aiBidExplained(who, hands[who], a);
        if (call !== 'Pass') {
          asked += 1;
          const found = callMeanings(a, 1500).get(call);
          if (found === undefined) missed += 1;
          else expect(found, `${a.calls.map(([, c]) => c).join(' ')} ${call}`).toBe(why);
        }
        a.applyCall(who, call);
      }
    }
    expect(asked).toBeGreaterThan(30);
    expect(missed / asked).toBeLessThan(0.15);
  });
});

describe('describeCall', () => {
  it('says plainly when the robots never make a call', () => {
    const m = describeCall('1S', undefined);
    expect(m.known).toBe(false);
    expect(m.title).toBe('No agreed meaning');
    expect(m.plain).toContain('♠');
  });

  it('explains a pass without reading a hand', () => {
    expect(describeCall('Pass', 'Fewer than 6 points.')).toMatchObject({ title: 'Pass', tags: [] });
  });

  it('names conventions from a label or a phrase', () => {
    expect(describeCall('2D', 'Transfer: 5+ ♥. Artificial.')).toMatchObject({ title: 'Transfer', tags: ['5+ ♥'] });
    expect(describeCall('2H', 'Completing the transfer to ♥.').title).toBe('Completing the transfer');
    expect(describeCall('3S', '3+ ♠, pre-emptive raise.')).toMatchObject({ title: 'Pre-emptive raise', tags: ['3+ ♠'] });
    expect(describeCall('2C', '5+ ♣, 10+ HCP. Forcing.')).toMatchObject({ title: 'Natural', tags: ['5+ ♣', '10+ HCP'] });
  });

  it('shows prose as the robots wrote it rather than as tags', () => {
    const m = describeCall('2D', 'Longest suit other than theirs, ♦. Answering the double.');
    expect(m.title).toBe('Answering the double');
    expect(m.tags).toEqual([]);
    expect(m.shows).toBe('Longest suit other than theirs, ♦. Answering the double.');
  });

  it('adds what game forcing and artificial mean', () => {
    const m = describeCall('2D', 'No 4-card major. Artificial.');
    expect(m.plain).toContain("doesn't promise the suit");
    expect(describeCall('2S', '5+ ♠, 12+ HCP. Game forcing.').plain).toContain('until you reach game');
  });
});

describe("Belt's doubles in the bid pad (PR 95 review)", () => {
  it('explains the forced double, not as a natural bid', () => {
    const d = describeCall('X', FORCED_ALERT, BELT);
    expect(d.title).toBe('Forced double');
    expect(d.plain).not.toMatch(/natural/i);
  });
  it('reads a Belt double with no table meaning as takeout', () => {
    expect(describeCall('X', undefined, BELT).plain).toContain('a takeout double');
    expect(describeCall('X', undefined).plain).toContain('a penalty double');
  });
});
