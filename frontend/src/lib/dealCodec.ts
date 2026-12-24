// The solved deal libraries, packed for the page (REQUIREMENTS E2).
//
// `data/*_deals.json` is shared with the Python app and the Worker, so it stays
// as it is. In the page, each deal's hands and trick counts are written out in
// full ("KS QS JS 6S …", "C:North": 6, …) 400 times a file: six files were
// 1.1 MB of the main script, 143 KB gzipped. The build (vite.config.ts,
// `compactDeals`) packs a library into three strings instead, and
// `decodeDeals` rebuilds exactly the same objects when the script loads:
//
// - `owners`: 52 letters a deal, the seat (N, E, S or W) holding each card in
//   the order ♠A ♠K … ♠2 ♥A … ♣2;
// - `tricks`: one hex digit (0-d) a strain and declarer, in `keys`' order;
// - `ids`: the deal ids.
//
// The build refuses a file that doesn't round-trip (a hand out of order, a
// field it doesn't know), so a packed library is never a different library.
// `dealCodec.test.ts` checks every file the same way.

const SEATS = ['North', 'East', 'South', 'West'] as const;
const SUIT_LETTERS = ['S', 'H', 'D', 'C'] as const;
const RANK_NAMES = ['A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3', '2'] as const;

export interface PlainDeal {
  id: number;
  hands: Record<string, string>;
  tricks: Record<string, number>;
}

export interface PackedDeals {
  keys: string[];
  ids: number[];
  owners: string;
  tricks: string;
}

/** Pack a library's deals; throws if they can't be rebuilt exactly. */
export function encodeDeals(deals: PlainDeal[]): PackedDeals {
  const keys = deals.length ? Object.keys(deals[0].tricks) : [];
  let owners = '';
  let tricks = '';
  for (const d of deals) {
    if (Object.keys(d).join() !== 'id,hands,tricks') throw new Error(`deal ${d.id}: fields ${Object.keys(d)}`);
    if (Object.keys(d.hands).join() !== SEATS.join()) throw new Error(`deal ${d.id}: seats ${Object.keys(d.hands)}`);
    if (Object.keys(d.tricks).join() !== keys.join()) throw new Error(`deal ${d.id}: trick keys out of order`);
    const owner = new Array<string>(52).fill('');
    for (const seat of SEATS) {
      for (const card of d.hands[seat].split(' ')) {
        const suit = SUIT_LETTERS.indexOf(card.slice(-1) as (typeof SUIT_LETTERS)[number]);
        const rank = RANK_NAMES.indexOf(card.slice(0, -1) as (typeof RANK_NAMES)[number]);
        if (suit < 0 || rank < 0 || owner[suit * 13 + rank]) throw new Error(`deal ${d.id}: card ${card}`);
        owner[suit * 13 + rank] = seat[0];
      }
    }
    if (owner.some((o) => !o)) throw new Error(`deal ${d.id}: not 52 cards`);
    owners += owner.join('');
    for (const k of keys) {
      const n = d.tricks[k];
      if (!Number.isInteger(n) || n < 0 || n > 13) throw new Error(`deal ${d.id}: ${k} = ${n}`);
      tricks += n.toString(16);
    }
  }
  const packed = { keys, ids: deals.map((d) => d.id), owners, tricks };
  if (JSON.stringify(decodeDeals(packed)) !== JSON.stringify(deals)) {
    throw new Error('the packed deals do not rebuild the library exactly');
  }
  return packed;
}

/** The library's deals again, field for field and in the same order. */
export function decodeDeals({ keys, ids, owners, tricks }: PackedDeals): PlainDeal[] {
  return ids.map((id, i) => {
    const owner = owners.slice(i * 52, i * 52 + 52);
    const hands: Record<string, string> = {};
    for (const seat of SEATS) {
      const cards: string[] = [];
      for (let c = 0; c < 52; c++) {
        if (owner[c] === seat[0]) cards.push(RANK_NAMES[c % 13] + SUIT_LETTERS[Math.floor(c / 13)]);
      }
      hands[seat] = cards.join(' ');
    }
    const counts: Record<string, number> = {};
    keys.forEach((k, j) => { counts[k] = parseInt(tricks[i * keys.length + j], 16); });
    return { id, hands, tricks: counts };
  });
}
