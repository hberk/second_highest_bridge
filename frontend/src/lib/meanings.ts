// What each call would mean if the player made it now, in the robots' system.
//
// A robot's alert depends only on the auction and the call, never on its
// cards: tests/test_bidding_calibration.py checks exactly that, for every call
// but Pass. So the meaning of any call can be found by asking the robots what
// they would bid, in this seat and this auction, with many different hands,
// and keeping the alert each call came with. The answer is the system's own
// words, so it can't drift from what the robots do -- and it is what partner,
// a robot, will take the call to mean.
//
// The sample is seeded from the auction, so the same auction always reads the
// same way. It is skewed towards strong and long hands, which uniform deals
// rarely reach: a 2C opening needs 22+ HCP, about one hand in 400.
import { RANKS, STRAIN_SYMBOLS, SUITS, card, parseBid, type Card } from './engine/card';
import { AuctionState } from './engine/auction';
import { aiBidExplained } from './engine/ai';
import { FORCED_ALERT, ownSystemFor } from './engine/belt';
import { beltCallMeanings } from './engine/beltBidding';
import { forcedDouble } from './engine/rulesets';
import { understoodAlert } from './engine/gib';

/** Hands asked per auction: about 100 ms on a laptop. */
export const SAMPLE_HANDS = 4000;

const DECK: Card[] = SUITS.flatMap((s) => RANKS.map((r) => card(s, r)));
const IS_HONOUR = DECK.map((c) => ['J', 'Q', 'K', 'A'].includes(c.rank));

/** mulberry32: small, fast, and good enough to deal cards. */
export function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** FNV-1a over the auction: the seed, so an auction always samples alike. */
export function seedOf(auction: AuctionState): number {
  const text = `${auction.dealer}|${auction.vulnerability}|${auction.calls.map(([, c]) => c).join(' ')}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

// `weightedHand`'s 13 largest keys so far, largest first, the cards they are
// for, and the same cards as a mark on each of the 52.
const topKeys = new Float64Array(13);
const topCards = new Uint8Array(13);
const picked = new Uint8Array(52);

/** One hand of 13, drawn without replacement with a weight per card
 *  (Efraimidis-Spirakis: take the 13 largest of u^(1/w)): its suit's in
 *  `suits`, times `honour` for an honour. The robots sample thousands of hands
 *  to read one call, so only the 13 are ever put in order. */
function weightedHand(rnd: () => number, honour: number, suits: readonly number[]): Card[] {
  let n = 0;
  for (let i = 0; i < 52; i++) {
    const weight = suits[(i / 13) | 0] * (IS_HONOUR[i] ? honour : 1);
    const u = rnd();
    const key = weight === 1 ? u : Math.pow(u, 1 / weight);
    let at = 12;
    if (n < 13) at = n++;
    else if (key > topKeys[12]) picked[topCards[12]] = 0;
    else continue;
    for (; at > 0 && topKeys[at - 1] < key; at--) {
      topKeys[at] = topKeys[at - 1];
      topCards[at] = topCards[at - 1];
    }
    topKeys[at] = key;
    topCards[at] = i;
    picked[i] = 1;
  }
  // Spades first, high to low in each suit, as `sortHand` has it.
  const hand: Card[] = [];
  for (let i = 51; i >= 0; i--) if (picked[i]) hand.push(DECK[i]);
  picked.fill(0);
  return hand;
}

/** A hand from a mix of shapes and strengths, so rare calls get asked about. */
export function sampleHand(rnd: () => number): Card[] {
  const pick = rnd();
  const suit = Math.floor(rnd() * 4);
  const other = Math.floor(rnd() * 4);
  const suits = [1, 1, 1, 1];
  let honour = 1;
  if (pick < 0.4) { /* uniform */ }
  else if (pick < 0.55) honour = 2.5;
  else if (pick < 0.65) honour = 6;
  else if (pick < 0.8) suits[suit] = 4;
  else if (pick < 0.9) suits[suit] = suits[other] = 3;
  else { suits[suit] = 3; honour = 2.5; }
  return weightedHand(rnd, honour, suits);
}

/** Every call the robots would make here, other than Pass, with its alert.
 *  A call no sampled hand made is missing: the system has no meaning for it
 *  here that the sample found. */
export function callMeanings(auction: AuctionState, hands = SAMPLE_HANDS): Map<string, string> {
  // Belt's own system reads its calls from its tables: no sampling, and the
  // pad shows what the robots mean (the forced double included).
  if (ownSystemFor(auction.ruleset)) return beltCallMeanings(auction);
  const meanings = sampled(auction, hands).meanings;
  // Buy it or belt it: a double that can't be a pass shows nothing.
  return auction.mustBelt() ? new Map([...meanings, ['X', FORCED_ALERT]]) : meanings;
}

/** Hits per call that `callMeaning` reads, then stops: `ENOUGH` in meanings.py. */
export const ENOUGH = 12;

/** The robots' alert for `call` if the player to act made it now, or null for
 *  a pass or a call no sampled hand made: `gib_alert` in meanings.py, which the
 *  robots use to read a person's call. It samples only until `call` has come up
 *  ENOUGH times, so a common call costs a few dozen hands, not SAMPLE_HANDS;
 *  when the bidding box has already sampled this auction it costs nothing. */
export function callMeaning(auction: AuctionState, call: string): string | null {
  if (call === 'Pass') return null;
  if (ownSystemFor(auction.ruleset)) return beltCallMeanings(auction).get(call) ?? null;
  const done = MEMO.get(keyOf(auction, SAMPLE_HANDS));
  if (done) return commonest(done.first.get(call) ?? []) ?? understoodAlert(auction, call);
  const here = copyOf(auction);
  const who = here.currentPlayer();
  const rnd = prng(seedOf(here));
  const whys: string[] = [];
  for (let i = 0; i < SAMPLE_HANDS && whys.length < ENOUGH; i++) {
    const [made, why] = aiBidExplained(who, sampleHand(rnd), here);
    if (made === call) whys.push(why);
  }
  return commonest(whys) ?? understoodAlert(here, call);
}

interface Sample {
  /** Each call's commonest alert over the whole sample: the bidding box. */
  meanings: Map<string, string>;
  /** Each call's first ENOUGH alerts, in sample order: `callMeaning`. */
  first: Map<string, string[]>;
}

/** Sampled auctions, newest last; shared by the bidding box, the robots'
 *  reading of your calls and the training recap, which ask about the same
 *  auctions. Bounded, as the table server keeps it for every table. */
const MEMO = new Map<string, Sample>();
const MEMO_MAX = 512;

const keyOf = (a: AuctionState, hands: number) =>
  `${hands}|${a.dealer}|${a.vulnerability}|${a.calls.map(([, c]) => c).join(' ')}`;

function copyOf(auction: AuctionState): AuctionState {
  // A private copy: the robots read the auction, and this one may be reactive.
  const here = new AuctionState(auction.dealer, auction.vulnerability);
  for (const [p, c] of auction.calls) here.applyCall(p, c);
  return here;
}

/** The commonest alert, ties to the first seen (Python's `max` over a dict). */
function commonest(whys: string[]): string | null {
  const count = new Map<string, number>();
  for (const w of whys) count.set(w, (count.get(w) ?? 0) + 1);
  let best: string | null = null;
  for (const [w, n] of count) if (best === null || n > count.get(best)!) best = w;
  return best;
}

function sampled(auction: AuctionState, hands: number): Sample {
  const key = keyOf(auction, hands);
  const hit = MEMO.get(key);
  if (hit) {
    MEMO.delete(key);
    MEMO.set(key, hit);
    return hit;
  }
  const here = copyOf(auction);
  const who = here.currentPlayer();
  const rnd = prng(seedOf(here));
  const tally = new Map<string, Map<string, number>>();
  const first = new Map<string, string[]>();
  for (let i = 0; i < hands; i++) {
    const [call, why] = aiBidExplained(who, sampleHand(rnd), here);
    if (call === 'Pass') continue;
    const forCall = tally.get(call) ?? new Map<string, number>();
    forCall.set(why, (forCall.get(why) ?? 0) + 1);
    tally.set(call, forCall);
    const seen = first.get(call) ?? [];
    if (seen.length < ENOUGH) seen.push(why);
    first.set(call, seen);
  }
  // Each call should read one way. If an auction the robots never reach on
  // their own splits it, take the commonest reading.
  const meanings = new Map<string, string>();
  for (const [call, whys] of tally) {
    meanings.set(call, [...whys].sort((a, b) => b[1] - a[1])[0][0]);
  }
  for (const call of here.legalCalls()) {
    if (meanings.has(call)) continue;
    const why = understoodAlert(here, call);     // a call the robots answer but never make
    if (why) meanings.set(call, why);
  }
  const out = { meanings, first };
  MEMO.set(key, out);
  if (MEMO.size > MEMO_MAX) MEMO.delete(MEMO.keys().next().value!);
  return out;
}

/** A sample as plain data, for a worker to send to the page. */
export interface SampleData {
  meanings: [string, string][];
  first: [string, string[]][];
}

/** The bidding box's sample of `auction`, as `callMeanings` would take it,
 *  as plain data: what `meaningsWorker.ts` works out off the page. */
export function sampleData(auction: AuctionState): SampleData {
  const s = sampled(auction, SAMPLE_HANDS);
  return { meanings: [...s.meanings], first: [...s.first] };
}

/** Keep a sample a worker took, so `callMeanings` and `callMeaning` find it
 *  in the memo as if the page had taken it. */
export function rememberSample(auction: AuctionState, data: SampleData): void {
  const key = keyOf(auction, SAMPLE_HANDS);
  if (MEMO.has(key)) return;
  MEMO.set(key, { meanings: new Map(data.meanings), first: new Map(data.first) });
  if (MEMO.size > MEMO_MAX) MEMO.delete(MEMO.keys().next().value!);
}

/** True when the bidding box's sample of `auction` is already in the memo. */
export function sampledAlready(auction: AuctionState): boolean {
  return MEMO.has(keyOf(auction, SAMPLE_HANDS));
}

// ── Saying it to a new player ────────────────────────────────────────────────

/** What the bidding box shows when a call is tapped once. */
export interface Meaning {
  /** "Negative double", "Transfer", "Natural", "No agreed meaning". */
  title: string;
  /** The alert's facts, one per tag: "4+ ♠", "6+ HCP". */
  tags: string[];
  /** The alert as the robots word it, when it reads better as a sentence than
   *  as tags ("Longest suit other than theirs, ♦."); null otherwise. */
  shows: string | null;
  /** One or two sentences for someone who doesn't know the convention. */
  plain: string;
  /** False when the robots never make this call here. */
  known: boolean;
}

/** A label before a colon ("Negative: 4+ ♠, 6+ HCP.") names the convention:
 *  the title it gets, by label. */
const LABELS: Record<string, string> = {
  Negative: 'Negative double',
  Penalty: 'Penalty double',
  'Penalty double': 'Penalty double',
  Takeout: 'Takeout double',
  'Lead-directing': 'Lead-directing double',
  'Support double': 'Support double',
  Responsive: 'Responsive double',
  'Reopening double': 'Reopening double',
  Transfer: 'Transfer',
  Texas: 'Texas transfer',
  Stayman: 'Stayman',
  'Minor Stayman': 'Minor Stayman',
  Smolen: 'Smolen',
  Gerber: 'Gerber',
  Quantitative: 'Quantitative',
  Cuebid: 'Cuebid raise',
  Michaels: 'Michaels cuebid',
  Unusual: 'Unusual notrump',
  Jacoby: 'Jacoby 2NT',
  Jordan: 'Jordan 2NT',
  Drury: 'Drury',
  Splinter: 'Splinter',
  Lebensohl: 'Lebensohl',
  DOPI: 'Keycard answer',
  'Already described': 'Already described',
};

/** Without a label, a phrase anywhere in the alert names it. First match
 *  wins, so longer phrases come before the shorter ones they contain. */
const PHRASES: [RegExp, string][] = [
  [/Keycard Blackwood/, 'Keycard Blackwood'],
  [/keycards/i, 'Keycard answer'],
  [/asks for kings/i, 'Asking for kings'],
  [/trump queen/i, 'Trump queen'],
  [/Weak two/, 'Weak two'],
  [/Weak jump overcall/, 'Weak jump overcall'],
  [/Weak jump shift/, 'Weak jump shift'],
  [/Strong jump shift/, 'Strong jump shift'],
  [/Pre-emptive raise/i, 'Pre-emptive raise'],
  [/Pre-emptive/i, 'Pre-empt'],
  [/Help-suit game try/, 'Help-suit game try'],
  [/Short-suit game try/, 'Short-suit game try'],
  [/^Asks where the short suit is/, 'Shortness ask'],
  [/^Short .: a singleton or void/, 'Shortness'],
  [/Fourth suit forcing/, 'Fourth suit forcing'],
  [/Super-accept/, 'Super-accept'],
  [/Inverted/, 'Inverted minor raise'],
  [/Limit raise/, 'Limit raise'],
  [/Free advance/, 'Free advance'],
  [/Waiting/, 'Waiting bid'],
  [/Positive/, 'Positive response'],
  [/Relay/, 'Relay'],
  [/Reverse/, 'Reverse'],
  [/Overcall/, 'Overcall'],
  [/Sign-off|To play/, 'To play'],
  [/22\+ HCP\. Strong/, 'Strong 2♣'],
  [/Penalty/, 'Penalty double'],
  [/[Tt]akeout/, 'Takeout double'],
  [/Minor Stayman/, 'Minor Stayman'],
  [/Stayman/, 'Stayman'],
  [/New minor forcing/, 'New minor forcing'],
  [/Completing the transfer/, 'Completing the transfer'],
  [/Completing the .*relay/, 'Completing the relay'],
  [/Answering the (reopening )?double/, 'Answering the double'],
  [/Choosing between partner's|Preference/, 'Preference'],
  [/support|agreeing the suit|partner's suit/, 'Support'],
  [/Free bid/, 'Free bid'],
  [/^Invitational/, 'Invitation'],
];

/** The sentence for each title. Every one is standard bridge, said plainly. */
const PLAIN: Record<string, string> = {
  'Negative double': 'Not for penalty. It shows length in the suits above and some points, and asks partner to pick the suit.',
  'Penalty double': 'You expect them to go down. Partner usually passes, and you score extra for each trick they fall short.',
  'Takeout double': "Not for penalty. It asks partner to name their best suit, usually one the opponents haven't bid.",
  'Lead-directing double': 'Their bid was artificial. The double shows a good holding in that suit and asks partner to lead it. Partner usually passes.',
  'Support double': 'Tells partner you have exactly three cards in their suit, without using up bidding room.',
  'Responsive double': 'Not for penalty. Partner has doubled too; this asks partner to choose between the unbid suits.',
  'Reopening double': "Asks partner to bid, but partner may pass and defend if they hold the opponents' suit.",
  Transfer: 'Asks partner to bid the next suit up, so the stronger hand plays the contract.',
  'Texas transfer': 'A transfer at the four level: partner bids the next suit up, and that is usually where you play.',
  Stayman: 'Asks partner for a four-card major. The asker holds one, or has an invitation without one. It says nothing about clubs.',
  'Minor Stayman': 'Asks partner about the minor suits, looking for a fit there.',
  Smolen: 'After Stayman finds no major, bids the four-card major to show five of the other one, so the notrump hand plays it.',
  Gerber: 'Asks partner how many aces they hold, on the way to a slam.',
  Quantitative: 'Asks partner to bid slam with a maximum, or pass with a minimum.',
  'Cuebid raise': "Bidding the opponents' suit to show a good raise of partner's suit. It says nothing about their suit.",
  'Michaels cuebid': "Bidding the opponents' suit to show two long suits of your own.",
  'Unusual notrump': 'Shows two long suits, usually the two lowest unbid ones. It is not a notrump bid.',
  'Jacoby 2NT': "Shows a strong raise of partner's major. Partner then describes their hand.",
  'Jordan 2NT': "After a takeout double, shows a good raise of partner's suit.",
  Drury: 'After partner opens in third or fourth seat, shows support and asks how strong the opening is.',
  Splinter: "A jump that shows support for partner's suit and a singleton or void in the suit you bid.",
  Lebensohl: 'Asks partner to bid 3♣, so you can then show a weak hand with a long suit.',
  'Keycard Blackwood': 'Asks partner how many of the five keycards (the four aces and the trump king) they hold.',
  'Keycard answer': 'Answers the keycard question, so partner can judge whether slam is there.',
  'Asking for kings': 'Every keycard is present: this asks for kings, on the way to a grand slam.',
  'Trump queen': 'Answers whether you hold the queen of trumps.',
  'Weak two': 'A weak hand with a six-card suit. It takes bidding room away from the opponents.',
  'Weak jump overcall': 'A jump that shows a weak hand with a long suit, to take bidding room away.',
  'Weak jump shift': 'A jump in a new suit showing a weak hand with a long suit.',
  'Strong jump shift': 'A jump in a new suit showing a strong hand, interested in slam.',
  'Pre-emptive raise': 'A raise on a weak hand with good support, to take bidding room away.',
  'Pre-empt': 'A weak hand with a long suit, bid high to take bidding room away from the opponents.',
  'Help-suit game try': 'Asks partner to bid game if they can help in this suit.',
  'Short-suit game try': 'Shows a singleton or void somewhere, without saying where. Partner can ask where with the next bid up, or choose between three and four of the major.',
  'Shortness ask': "Asks opener where the singleton or void is. Then you choose three or four of the major.",
  Shortness: 'Answers the ask: the singleton or void is in the suit named, which three of the major names when that suit has no bid of its own.',
  'Fourth suit forcing': 'Bidding the last unbid suit asks partner to describe their hand further. It says nothing about that suit.',
  'Super-accept': 'Accepts the transfer with a jump, showing a maximum and four-card support.',
  'Inverted minor raise': "A raise of partner's minor that is stronger than it looks. Partner must bid again.",
  'Limit raise': 'Support for partner and an invitation: partner bids game with more than a minimum.',
  'Free advance': "A new suit after partner's overcall, showing some values.",
  'Waiting bid': 'Says nothing about diamonds. It keeps the auction low so the strong hand can describe itself.',
  'Positive response': 'Answers the strong 2♣ with real values and a suit or a balanced hand.',
  Relay: 'Asks partner to make the cheapest bid, so you can describe your hand next.',
  Reverse: 'A second suit bid in a way that shows extra strength.',
  Overcall: 'A bid in your own suit after the opponents opened.',
  'To play': 'Says where you want to play. Partner should normally pass.',
  'Strong 2♣': 'The strongest opening. It says nothing about clubs, and partner must keep bidding.',
  'Already described': 'Your hand is already described, so this adds nothing new.',
  'New minor forcing': 'Asks partner to describe their hand further, usually whether they have support for your major. It says nothing about the minor.',
  'Completing the transfer': 'Partner asked you to bid this suit, so you do. It says nothing new about your hand.',
  'Completing the relay': 'Partner asked you to make this bid, so you do. Partner will say more next.',
  'Answering the double': "Partner's takeout double asked for your best suit. This answers it.",
  Preference: "Picks between suits partner has shown. It doesn't promise extra length.",
  Support: "Support for partner's suit: you're agreeing on trumps.",
  'Free bid': 'You bid even though the opponents gave partner another turn, so it shows real values.',
  Invitation: 'Asks partner to bid game with a little extra, or to stop.',
  Artificial: "Artificial: it doesn't promise the suit it names.",
  Natural: 'A natural bid: it shows the suit or notrump you bid, with the strength above.',
  'Forced double': 'The last seat may not pass an undoubled bid, so this double shows nothing about your hand.',
  Double: 'A double: it shows what is above.',
  Redouble: 'A redouble: it shows what is above.',
};

/** Extra lines, added unless the title (third) already says the same. */
const NOTES: [RegExp, string, string][] = [
  [/Game forcing/i, 'Partner must keep bidding until you reach game.', ''],
  [/Invitational|invites/i, 'Partner bids game with a little extra, or stops.', 'Invitation'],
];

/** Phrases that name the convention rather than state a fact: not tags. */
const NOT_TAGS = /^(Natural|Artificial|Forcing|Game forcing|Invitational|Pre-emptive|Pre-emptive raise|Weak two|Positive|Waiting|Relay|Reverse|Overcall|Limit raise|Super-accept|Free advance|Help-suit game try|Short-suit game try|Fourth suit forcing|Strong|Sign-off|To play|Weak jump overcall|Weak jump shift|Strong jump shift|Inverted)$/i;

function natural(call: string, ruleset: string | null): string {
  const bid = parseBid(call);
  // Belt's system reads every free double as takeout (belt_bidding.py).
  if (!bid) return call === 'X' ? (forcedDouble(ruleset) ? 'a takeout double' : 'a penalty double') : 'a redouble';
  return bid[1] === 'NT' ? 'a natural notrump bid' : `natural, showing ${STRAIN_SYMBOLS[bid[1]]}`;
}

/** What a call shows, for the box a first tap opens. `alert` is the robots'
 *  own wording from `callMeanings`, or undefined when they never make it. */
export function describeCall(call: string, alert: string | undefined, ruleset: string | null = null): Meaning {
  if (call === 'Pass') {
    return {
      title: 'Pass', tags: [], shows: null, known: true,
      plain: 'You have nothing to add for now. Three passes in a row after a bid end the auction.',
    };
  }
  if (alert === undefined) {
    return {
      title: 'No agreed meaning', tags: [], shows: null, known: false,
      plain: `The robots never make this call here, so their system gives it no meaning. Partner will most likely read it as ${natural(call, ruleset)}.`,
    };
  }
  const label = /^([A-Z][A-Za-z -]*?):\s*/.exec(alert);
  const body = label ? alert.slice(label[0].length) : alert;
  const title = (label ? LABELS[label[1]] ?? label[1] : undefined)
    ?? PHRASES.find(([re]) => re.test(alert))?.[1]
    ?? (/Artificial/.test(alert) ? 'Artificial' : call === 'X' ? 'Double' : call === 'XX' ? 'Redouble' : 'Natural');

  const facts = body.split(/[.;]\s*|,\s*/)
    .map((t) => t.trim())
    .filter((t) => t && !NOT_TAGS.test(t) && t.toLowerCase() !== title.toLowerCase());
  // Short facts ("4+ ♠", "balanced") read well as tags; prose doesn't, so an
  // alert with any prose in it is shown as the robots wrote it.
  const asTags = facts.every((t) => /\d/.test(t) || t.length <= 16);

  const lines = [PLAIN[title] ?? PLAIN.Natural];
  if (/Artificial/.test(alert) && title !== 'Artificial' && !/says nothing|not a notrump|doesn't promise/i.test(lines[0])) {
    lines.push(PLAIN.Artificial);
  }
  for (const [re, line, unless] of NOTES) if (re.test(alert) && title !== unless) lines.push(line);
  return {
    title,
    tags: asTags ? facts : [],
    shows: asTags || !facts.length ? null : body,
    plain: lines.join(' '),
    known: true,
  };
}
