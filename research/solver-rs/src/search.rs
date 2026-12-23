//! Exact double dummy search: zero-window alpha-beta, transposition table,
//! rank-equivalence reduction, trick-first move ordering.
//!
//! Direct port of `bridge/solver/search.py`'s PRODUCTION configuration only.
//! The Python version keeps four independently-switchable flags
//! (use_table / normalise_key / reduce_moves / ordering) so each optimisation
//! could be measured in isolation during development — that ablation work is
//! done and recorded in docs/SOLVER.md, so this port hard-codes the winning
//! configuration (all four on, ordering="trick") rather than re-porting the
//! switches. If a fifth optimisation ever needs the same kind of ablation,
//! add the flags back here first.
//!
//! Every idea below is explained at length in search.py; comments here are
//! kept short and point back there rather than repeating the reasoning.

use crate::bitstate::{
    cards_in, legal_moves, resolve, suit_of, tricks_available, Position, SecondHighest,
    NS_SEATS, RANKS_PER_SUIT, SEAT_COUNT, SUIT_MASK,
};

/// The most transposition-table slots a `Search` keeps.
///
/// The table had no bound, and it grows by doubling: on challenge deal 197
/// (2NT by South, every card of the hand scored by `line_values`) it reached
/// 206 million entries and 8.9 GB, and two such deals at once swapped a 16 GB
/// machine to a standstill. 2^26 slots of 24 bytes are 1.6 GB, so the table
/// never grows past that (2.4 GB for the moment the last doubling copies).
///
/// Once it is full, a new position overwrites the shallowest of the four in
/// its bucket (`Table`): a deep position is the expensive one to search
/// again. Sound for any size: an entry only caches bounds on a position's
/// value, so losing one costs search time, never a different answer --
/// `tests/fixture.rs` re-checks the fixture with tiny limits.
pub const MAX_TABLE_ENTRIES: usize = 1 << 26;

/// Slots in one bucket: where a position may be stored.
const WAYS: usize = 4;

/// The slots a table starts with, and grows from by doubling.
const FIRST_SLOTS: usize = 1 << 16;

/// The transposition table: bounds on N/S's tricks from a position, and its
/// tricks left, at most `limit` slots in buckets of `WAYS`.
///
/// It replaced a hash map that, when full, dropped its shallow half
/// (2026-10-22). In the History replayer's order (last trick first, one
/// `Search` per board) on 10 stored robot lines, tricks 1-2 took 39 s median
/// and 403 s at worst with 4M slots (100 MB), against 139 s and 906 s for the
/// map capped at 1M entries (~130 MB), every card's value identical. The map
/// emptied half of itself over 100 times on a hard board and rebuilt the
/// rest each time; a full bucket here loses one shallow entry.
///
/// A slot is three words: the key's two halves, then the low bound, high
/// bound and tricks left a byte each. Tricks left 0 marks an empty slot,
/// since a stored position always has a trick to play, so a new table is
/// zeroed memory.
struct Table {
    slots: Vec<[u64; 3]>,
    limit: usize,
    len: usize,
}

impl Table {
    fn new(limit: usize, first: usize) -> Self {
        let limit = limit.max(WAYS).next_power_of_two();
        Table { slots: vec![[0; 3]; first.clamp(WAYS, limit).next_power_of_two()], limit, len: 0 }
    }

    /// The first slot of a key's bucket. The key's bits are packed by suit,
    /// so they're mixed (MurmurHash3's finaliser) before any are taken: an
    /// unmixed multiply left whole suits out of the index, and the search was
    /// 3.6x slower for the collisions.
    #[inline(always)]
    fn bucket(&self, k0: u64, k1: u64) -> usize {
        let mut h = k0 ^ k1.wrapping_mul(0xC2B2_AE3D_27D4_EB4F);
        h ^= h >> 33;
        h = h.wrapping_mul(0xFF51_AFD7_ED55_8CCD);
        h ^= h >> 33;
        h = h.wrapping_mul(0xC4CE_B9FE_1A85_EC53);
        h ^= h >> 33;
        (h as usize) & (self.slots.len() - WAYS)
    }

    /// The low and high bounds stored for a key.
    #[inline(always)]
    fn get(&self, key: u128) -> Option<(i32, i32)> {
        let (k0, k1) = (key as u64, (key >> 64) as u64);
        let b = self.bucket(k0, k1);
        for slot in &self.slots[b..b + WAYS] {
            if slot[0] == k0 && slot[1] == k1 && slot[2] >> 16 != 0 {
                return Some(((slot[2] & 0xFF) as i32, (slot[2] >> 8 & 0xFF) as i32));
            }
        }
        None
    }

    /// Store a key's bounds: in its own slot if it has one, else an empty
    /// one, else over the bucket's shallowest. True when that overwrote
    /// another position.
    fn put(&mut self, key: u128, low: i32, high: i32, tricks_left: i32) -> bool {
        if self.len * 4 >= self.slots.len() * 3 && self.slots.len() < self.limit {
            self.grow();
        }
        let (k0, k1) = (key as u64, (key >> 64) as u64);
        let b = self.bucket(k0, k1);
        let mut target = b;
        for i in b..b + WAYS {
            let slot = &self.slots[i];
            if slot[0] == k0 && slot[1] == k1 && slot[2] >> 16 != 0 {
                target = i;
                break;
            }
            if slot[2] >> 16 < self.slots[target][2] >> 16 {
                target = i;
            }
        }
        let old = self.slots[target];
        let replaced = old[2] >> 16 != 0 && (old[0] != k0 || old[1] != k1);
        if old[2] >> 16 == 0 {
            self.len += 1;
        }
        self.slots[target] = [k0, k1, low as u64 | (high as u64) << 8 | (tricks_left as u64) << 16];
        replaced
    }

    /// Double the slots and put every entry back.
    fn grow(&mut self) {
        let doubled = vec![[0; 3]; self.slots.len() * 2];
        let old = std::mem::replace(&mut self.slots, doubled);
        self.len = 0;
        for slot in old {
            if slot[2] >> 16 != 0 {
                let key = slot[0] as u128 | (slot[1] as u128) << 64;
                let depth = (slot[2] >> 16) as i32;
                self.put(key, (slot[2] & 0xFF) as i32, (slot[2] >> 8 & 0xFF) as i32, depth);
            }
        }
    }
}

pub struct Search<'a> {
    trump: Option<u32>,
    sh: &'a SecondHighest,
    /// BELT's rule (the highest card wins), where sure tricks bound the search.
    highest: bool,
    table: Table,
    pub nodes: u64,
    pub probes: u64,
    pub hits: u64,
    /// Times a full bucket lost a position to a new one.
    pub clears: u64,
}

impl<'a> Search<'a> {
    pub fn new(trump: Option<u32>, sh: &'a SecondHighest) -> Self {
        Self::with_limit(trump, sh, MAX_TABLE_ENTRIES)
    }

    /// A search whose table holds at most `limit` slots (rounded up to a
    /// power of two, at least 4). It starts small and doubles as it fills.
    pub fn with_limit(trump: Option<u32>, sh: &'a SecondHighest, limit: usize) -> Self {
        Self::with_table(trump, sh, limit, FIRST_SLOTS)
    }

    /// As `with_limit`, but every slot is allocated at once, so memory never
    /// passes the final size: growing copies the table, and for that moment
    /// holds one and a half times it. For the browser, where memory is the
    /// limit and a whole board fills the table anyway.
    pub fn preallocated(trump: Option<u32>, sh: &'a SecondHighest, limit: usize) -> Self {
        Self::with_table(trump, sh, limit, limit)
    }

    fn with_table(trump: Option<u32>, sh: &'a SecondHighest, limit: usize, first: usize) -> Self {
        Search {
            trump,
            sh,
            highest: sh.is_highest(),
            table: Table::new(limit, first),
            nodes: 0,
            probes: 0,
            hits: 0,
            clears: 0,
        }
    }

    /// Positions in the table.
    pub fn table_len(&self) -> usize {
        self.table.len
    }

    // ── Rank equivalence ────────────────────────────────────────────────

    /// Position key with ranks compressed to their order among live cards.
    /// Only valid at a trick boundary (search.py's `_key`, normalise_key=True path).
    ///
    /// Not a literal port of the bit-shift scheme in search.py's `_key`: that
    /// version builds the key with four 13-bit left-shifts per suit (one per
    /// seat), which is fine for Python's arbitrary-precision ints but silently
    /// wraps in any fixed-width Rust integer — the ~210-bit result overflowed
    /// u64 and caused real transposition-table collisions, caught by
    /// tests/fixture.rs disagreeing with the frozen fixture on two positions.
    ///
    /// This computes the same INFORMATION (which of 4 seats holds each live,
    /// rank-compressed position — a 2-bit code per position) but packs it
    /// densely: up to 13 live positions per suit * 2 bits = 26 bits per suit,
    /// 4 suits + 2 bits for leader = 106 bits, well inside u128. The two
    /// encodings are not byte-compatible, and don't need to be — only that
    /// positions in the same rank-equivalence class map to the same key here,
    /// which this preserves exactly (same compression logic, same leader).
    fn key(&self, hands: &[u64; 4], leader: u32) -> u128 {
        let mut key: u128 = leader as u128;
        for suit in 0..4u32 {
            let base = suit * RANKS_PER_SUIT;
            let h: [u64; 4] = [
                (hands[0] >> base) & SUIT_MASK,
                (hands[1] >> base) & SUIT_MASK,
                (hands[2] >> base) & SUIT_MASK,
                (hands[3] >> base) & SUIT_MASK,
            ];

            let mut suit_code: u128 = 0;
            let mut position = 0u32;
            let mut live = h[0] | h[1] | h[2] | h[3];
            while live != 0 {
                let low = live & live.wrapping_neg();
                let seat_code: u128 = if h[0] & low != 0 {
                    0
                } else if h[1] & low != 0 {
                    1
                } else if h[2] & low != 0 {
                    2
                } else {
                    3
                };
                suit_code |= seat_code << (2 * position);
                position += 1;
                live ^= low;
            }
            // `position` is now the live count for this suit (0-13). It must be
            // packed in too, not just the per-position seat codes: a single
            // card held by seat 0 (code 0b00) is bit-identical to zero live
            // cards, and more generally any all-seat-0 prefix collides with a
            // shorter or empty suit. A real collision from exactly this hole
            // was caught by tests/fixture.rs on random-3-04 (disagreed with
            // the frozen fixture) — 4 bits for the count plus 26 for up to 13
            // two-bit codes is 30 bits per suit, 122 total with the 2-bit
            // leader, comfortably inside u128.
            key = (key << 30) | ((position as u128) << 26) | suit_code;
        }
        key
    }

    /// Drop moves interchangeable with a lower card of the same run.
    /// search.py's `_distinct_moves`.
    fn distinct_moves(&self, hands: &[u64; 4], seat: usize, moves: u64, table: u64) -> u64 {
        let elsewhere = ((hands[0] | hands[1] | hands[2] | hands[3]) & !hands[seat]) | table;
        let mut keep: u64 = 0;

        for suit in 0..4u32 {
            let base = suit * RANKS_PER_SUIT;
            let mut mine = (moves >> base) & SUIT_MASK;
            if mine == 0 {
                continue;
            }
            let others = (elsewhere >> base) & SUIT_MASK;

            let mut previous: i32 = -1;
            while mine != 0 {
                let low = mine & mine.wrapping_neg();
                let rank = low.trailing_zeros() as i32;
                let gap: u64 = ((1u64 << rank) - 1) & !((1u64 << (previous + 1)) - 1);
                if previous < 0 || (others & gap) != 0 {
                    keep |= low << base;
                }
                previous = rank;
                mine ^= low;
            }
        }
        keep
    }

    // ── Move ordering ───────────────────────────────────────────────────

    /// search.py's `_ordered` with ordering="trick": the cards that win the
    /// trick for the seat's side so far first, each group low to high. Into
    /// an array, not a Vec: allocating two per node was 15% of the search
    /// (2026-10-22, same nodes).
    fn ordered(&self, hands: &[u64; 4], moves: u64, seat: u32, leader: u32, trick: &[u32]) -> ([u32; 13], usize) {
        let mut out = [0u32; 13];
        let mut n = 0;
        if self.highest && trick.is_empty() && moves.count_ones() >= 2 {
            return self.ordered_leads(hands, moves, seat);
        }
        if trick.is_empty() || moves.count_ones() < 2 {
            for card in cards_in(moves) {
                out[n] = card;
                n += 1;
            }
            return (out, n);
        }

        let trump = self.trump;
        let mut winning_suit = suit_of(trick[0]);
        if let Some(t) = trump {
            if trick.iter().any(|&c| suit_of(c) == t) {
                winning_suit = t;
            }
        }

        let base = winning_suit * RANKS_PER_SUIT;
        let ceiling = base + RANKS_PER_SUIT;
        let mut ranks: u64 = 0;
        let mut holder = [u32::MAX; 13];
        for (offset, &played) in trick.iter().enumerate() {
            if played >= base && played < ceiling {
                let rank = (played - base) as usize;
                ranks |= 1u64 << rank;
                holder[rank] = (leader + offset as u32) % SEAT_COUNT;
            }
        }

        let side = seat & 1;
        let standing = holder[self.sh.get(ranks) as usize];
        // Mirrors Python's `can_ruff = trump is not None and winning_suit != trump`
        let can_ruff = trump.is_some() && trump != Some(winning_suit);

        let mut losing = [0u32; 13];
        let mut lost = 0;
        for card in cards_in(moves) {
            let winner = if can_ruff && suit_of(card) == trump.unwrap() {
                seat
            } else if card >= base && card < ceiling {
                let rank = (card - base) as usize;
                let second = self.sh.get(ranks | (1u64 << rank)) as usize;
                if second == rank {
                    seat
                } else {
                    holder[second]
                }
            } else {
                standing
            };
            if (winner & 1) == side {
                out[n] = card;
                n += 1;
            } else {
                losing[lost] = card;
                lost += 1;
            }
        }
        if self.highest && trick.len() < 3 {
            return self.belt_in_trick(hands, seat, trick, winning_suit, &out[..n], &losing[..lost]);
        }
        out[n..n + lost].copy_from_slice(&losing[..lost]);
        (out, n + lost)
    }

    /// BELT, second and third hand: the provisional winners split by whether
    /// a later opponent can still beat them. Sure winners first (lowest
    /// first); then, second hand, the losing cards (second hand low) before
    /// the unsure winners, and third hand the unsure winners first.
    fn belt_in_trick(&self, hands: &[u64; 4], seat: u32, trick: &[u32], winning_suit: u32,
                     winning: &[u32], losing: &[u32]) -> ([u32; 13], usize) {
        let led = suit_of(trick[0]);
        let later: [u32; 2] = [(seat + 1) % SEAT_COUNT, (seat + 3) % SEAT_COUNT];
        // Only opponents still to play matter: seat+1 always is one when
        // seat is second or third; seat+3 (= seat-1) already played.
        let opp = later[0];
        let opp_hand = hands[opp as usize];
        let led_mask = SUIT_MASK << (led * RANKS_PER_SUIT);
        let trump_mask = self.trump.map(|t| SUIT_MASK << (t * RANKS_PER_SUIT)).unwrap_or(0);
        let opp_can_ruff = winning_suit == led && self.trump.is_some()
            && self.trump != Some(led) && opp_hand & led_mask == 0 && opp_hand & trump_mask != 0;
        let mut sure = [0u32; 13];
        let mut ns = 0;
        let mut unsure = [0u32; 13];
        let mut nu = 0;
        for &card in winning {
            let suit = suit_of(card);
            let suit_hand = (opp_hand >> (suit * RANKS_PER_SUIT)) & SUIT_MASK;
            let rank = card - suit * RANKS_PER_SUIT;
            let beaten = if suit == winning_suit || Some(suit) == self.trump {
                let follows_or_ruffs = if suit == led {
                    suit_hand >> (rank + 1) != 0 || opp_can_ruff
                } else {
                    // a ruff: overruffed only by a higher trump, and only when void in the led suit
                    opp_hand & led_mask == 0 && suit_hand >> (rank + 1) != 0
                };
                follows_or_ruffs
            } else {
                // a card that doesn't head the trick: partner's card stands
                true
            };
            if beaten {
                unsure[nu] = card;
                nu += 1;
            } else {
                sure[ns] = card;
                ns += 1;
            }
        }
        let mut out = [0u32; 13];
        let mut n = 0;
        let push = |cards: &[u32], out: &mut [u32; 13], n: &mut usize| {
            out[*n..*n + cards.len()].copy_from_slice(cards);
            *n += cards.len();
        };
        push(&sure[..ns], &mut out, &mut n);
        if trick.len() == 1 {
            push(losing, &mut out, &mut n);
            push(&unsure[..nu], &mut out, &mut n);
        } else {
            push(&unsure[..nu], &mut out, &mut n);
            push(losing, &mut out, &mut n);
        }
        (out, n)
    }

    /// BELT only: leads in three groups, a guess that only orders. First the
    /// leader's winners (above every other card of the suit), then low cards
    /// of suits where partner holds the winner, then the rest; low first in
    /// each, winners high first.
    fn ordered_leads(&self, hands: &[u64; 4], moves: u64, seat: u32) -> ([u32; 13], usize) {
        let partner = hands[((seat + 2) % SEAT_COUNT) as usize];
        let opps = hands[((seat + 1) % SEAT_COUNT) as usize] | hands[((seat + 3) % SEAT_COUNT) as usize];
        let mut groups = [[0u32; 13]; 3];
        let mut sizes = [0usize; 3];
        for suit in 0..4u32 {
            let base = suit * RANKS_PER_SUIT;
            let mine = (moves >> base) & SUIT_MASK;
            if mine == 0 {
                continue;
            }
            let theirs = (opps >> base) & SUIT_MASK;
            let pards = (partner >> base) & SUIT_MASK;
            let top_of = |m: u64| if m == 0 { -1i32 } else { 63 - m.leading_zeros() as i32 };
            let their_top = top_of(theirs);
            let pard_top = top_of(pards);
            let mut cards: [u32; 13] = [0; 13];
            let mut k = 0;
            let mut m = mine;
            while m != 0 {
                let low = m & m.wrapping_neg();
                cards[k] = low.trailing_zeros() + base;
                k += 1;
                m ^= low;
            }
            // winners, high first
            for i in (0..k).rev() {
                let rank = (cards[i] - base) as i32;
                if rank > their_top && rank > pard_top {
                    groups[0][sizes[0]] = cards[i];
                    sizes[0] += 1;
                }
            }
            let g = if pard_top > their_top { 1 } else { 2 };
            for &card in &cards[..k] {
                let rank = (card - base) as i32;
                if !(rank > their_top && rank > pard_top) {
                    groups[g][sizes[g]] = card;
                    sizes[g] += 1;
                }
            }
        }
        let mut out = [0u32; 13];
        let mut n = 0;
        for g in 0..3 {
            out[n..n + sizes[g]].copy_from_slice(&groups[g][..sizes[g]]);
            n += sizes[g];
        }
        (out, n)
    }

    // ── Sure tricks (BELT) ───────────────────────────────────────────────

    /// Tricks the leader can cash from their own hand without giving up the
    /// lead, under the highest-card rule: in each suit, the cards above every
    /// card anyone else holds in it. Partner's cards count as anyone else, so
    /// no entry is ever needed. In a side suit, an opponent who holds a trump
    /// can ruff once void, so the run counts only as far as each such
    /// opponent can follow. Cashing one suit never shortens another for an
    /// opponent who could ruff it (they follow, holding the suit, or count 0
    /// for it), so the suits add up; top trumps win whenever they're led.
    fn sure_tricks(&self, hands: &[u64; 4], leader: u32) -> i32 {
        let own = self.cashable(hands, leader);
        // Or: lead low to partner's winner, then cash partner's. The entry
        // must not be ruffable, and the leader's card must be below partner's.
        let partner = (leader + 2) % SEAT_COUNT;
        let opps = [(leader + 1) % SEAT_COUNT, (leader + 3) % SEAT_COUNT];
        let trump_mask = self.trump.map(|t| SUIT_MASK << (t * RANKS_PER_SUIT));
        let mut best = own;
        for suit in 0..4u32 {
            let base = suit * RANKS_PER_SUIT;
            let mine = (hands[leader as usize] >> base) & SUIT_MASK;
            let pards = (hands[partner as usize] >> base) & SUIT_MASK;
            if mine == 0 || pards == 0 {
                continue;
            }
            let theirs = ((hands[opps[0] as usize] | hands[opps[1] as usize]) >> base) & SUIT_MASK;
            let pard_top = 63 - pards.leading_zeros();
            if theirs != 0 && 63 - theirs.leading_zeros() > pard_top {
                continue;
            }
            let low = mine.trailing_zeros();
            if low > pard_top {
                continue;
            }
            if let Some(tm) = trump_mask {
                if self.trump != Some(suit)
                    && opps.iter().any(|&o| hands[o as usize] & tm != 0
                        && (hands[o as usize] >> base) & SUIT_MASK == 0)
                {
                    continue;
                }
            }
            let mut after = *hands;
            after[leader as usize] &= !(1u64 << (base + low));
            after[partner as usize] &= !(1u64 << (base + pard_top));
            // Opponents follow to the entry: each loses a card of the suit
            // (the lowest, which keeps the count of their winners honest).
            for &o in &opps {
                let theirs = (after[o as usize] >> base) & SUIT_MASK;
                if theirs != 0 {
                    after[o as usize] &= !((theirs & theirs.wrapping_neg()) << base);
                }
            }
            let via = 1 + self.cashable(&after, partner);
            if via > best {
                best = via;
            }
        }
        best
    }

    /// The seat holding the highest trump still out, if any.
    fn top_trump_holder(&self, hands: &[u64; 4]) -> Option<u32> {
        let t = self.trump?;
        let base = t * RANKS_PER_SUIT;
        let mut best: Option<(u32, u32)> = None;
        for seat in 0..SEAT_COUNT {
            let trumps = (hands[seat as usize] >> base) & SUIT_MASK;
            if trumps != 0 {
                let top = 63 - trumps.leading_zeros();
                if best.map_or(true, |(_, r)| top > r) {
                    best = Some((seat, top));
                }
            }
        }
        best.map(|(seat, _)| seat)
    }

    /// The leader's cashable winners, the leader's own hand only.
    fn cashable(&self, hands: &[u64; 4], leader: u32) -> i32 {
        let me = hands[leader as usize];
        let partner = hands[((leader + 2) % SEAT_COUNT) as usize];
        let opps = [
            hands[((leader + 1) % SEAT_COUNT) as usize],
            hands[((leader + 3) % SEAT_COUNT) as usize],
        ];
        let trump_mask = self.trump.map(|t| SUIT_MASK << (t * RANKS_PER_SUIT));
        let mut total = 0i32;
        for suit in 0..4u32 {
            let base = suit * RANKS_PER_SUIT;
            let mine = (me >> base) & SUIT_MASK;
            if mine == 0 {
                continue;
            }
            let others = ((opps[0] | opps[1] | partner) >> base) & SUIT_MASK;
            let above = if others == 0 {
                mine
            } else {
                let top = 63 - others.leading_zeros();
                mine & !((1u64 << (top + 1)) - 1)
            };
            let mut run = above.count_ones() as i32;
            if let Some(tm) = trump_mask {
                if self.trump != Some(suit) {
                    for opp in opps {
                        if opp & tm != 0 {
                            run = run.min(((opp >> base) & SUIT_MASK).count_ones() as i32);
                        }
                    }
                }
            }
            total += run;
        }
        total
    }

    // ── Zero-window search ──────────────────────────────────────────────

    /// Can N/S still take at least `need` tricks? Called at trick boundaries.
    fn reach(&mut self, hands: [u64; 4], leader: u32, need: i32, tricks_left: i32) -> bool {
        if need <= 0 {
            return true;
        }
        if need > tricks_left {
            return false;
        }

        self.probes += 1;
        let key = self.key(&hands, leader);
        let mut low = 0i32;
        let mut high = tricks_left;
        if let Some((l, h)) = self.table.get(key) {
            low = l;
            high = h;
            if need <= low {
                self.hits += 1;
                return true;
            }
            if need > high {
                self.hits += 1;
                return false;
            }
        }

        // BELT only: tricks the side on lead takes for sure bound the answer
        // without a search. Sound under the highest-card rule, never under
        // second-highest, where a top card can lose.
        let result = if self.highest {
            let sure = self.sure_tricks(&hands, leader).min(tricks_left);
            // The top trump always takes a trick for its side: whatever trick
            // it falls on, nothing beats it.
            let (ns_top, ew_top) = match self.top_trump_holder(&hands) {
                Some(seat) if NS_SEATS.contains(&seat) => (1, 0),
                Some(_) => (0, 1),
                None => (0, 0),
            };
            let (ns_min, ns_max) = if NS_SEATS.contains(&leader) {
                (sure.max(ns_top), tricks_left - ew_top)
            } else {
                (ns_top, tricks_left - sure.max(ew_top))
            };
            if need <= ns_min {
                Some(true)
            } else if need > ns_max {
                Some(false)
            } else {
                None
            }
        } else {
            None
        };
        let result = match result {
            Some(known) => known,
            None => self.in_trick(hands, leader, [0; 4], 0, 0, need, tricks_left),
        };

        if result {
            if need > low {
                low = need;
            }
        } else if need - 1 < high {
            high = need - 1;
        }
        if self.table.put(key, low, high, tricks_left) {
            self.clears += 1;
        }
        result
    }

    /// Play out the trick in progress. No table probes: mid-trick only.
    /// search.py's `_in_trick`.
    #[allow(clippy::too_many_arguments)]
    fn in_trick(
        &mut self,
        hands: [u64; 4],
        leader: u32,
        trick: [u32; 4],
        trick_len: usize,
        table: u64,
        need: i32,
        tricks_left: i32,
    ) -> bool {
        self.nodes += 1;

        let seat = (leader + trick_len as u32) % SEAT_COUNT;
        let led = if trick_len == 0 {
            None
        } else {
            Some(suit_of(trick[0]))
        };
        let moves = legal_moves(hands[seat as usize], led);
        let moves = self.distinct_moves(&hands, seat as usize, moves, table);

        let maximizing = NS_SEATS.contains(&seat);
        let (ordered, count) = self.ordered(&hands, moves, seat, leader, &trick[..trick_len]);

        for &card in &ordered[..count] {
            let mut rest = hands;
            rest[seat as usize] &= !(1u64 << card);
            let mut buf = trick;
            buf[trick_len] = card;
            let new_len = trick_len + 1;

            let ok = if new_len == SEAT_COUNT as usize {
                let winner = resolve(&buf[..4], leader, self.trump, self.sh);
                let gained = if NS_SEATS.contains(&winner) { 1 } else { 0 };
                self.reach(rest, winner, need - gained, tricks_left - 1)
            } else {
                self.in_trick(
                    rest,
                    leader,
                    buf,
                    new_len,
                    table | (1u64 << card),
                    need,
                    tricks_left,
                )
            };

            if maximizing {
                if ok {
                    return true;
                }
            } else if !ok {
                return false;
            }
        }
        !maximizing
    }

    // ── Entry points ─────────────────────────────────────────────────────

    /// Can N/S take at least `need` tricks from this position?
    pub fn reaches(&mut self, position: &Position, need: i32) -> bool {
        let tricks = tricks_available(position) as i32;
        if position.trick_len > 0 {
            let mut table: u64 = 0;
            for i in 0..position.trick_len as usize {
                table |= 1u64 << position.trick[i];
            }
            self.in_trick(
                position.hands,
                position.leader,
                position.trick,
                position.trick_len as usize,
                table,
                need,
                tricks,
            )
        } else {
            self.reach(position.hands, position.leader, need, tricks)
        }
    }

    /// Tricks N/S take with optimal play, by binary search on `reaches`.
    pub fn value(&mut self, position: &Position) -> i32 {
        let mut low = 0i32;
        let mut high = tricks_available(position) as i32;
        while low < high {
            let mid = (low + high + 1) / 2;
            if self.reaches(position, mid) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        low
    }

    /// Tricks N/S take, found by stepping outward from a first guess.
    /// search.py's `value_from`.
    pub fn value_from(&mut self, position: &Position, guess: i32) -> i32 {
        let total = tricks_available(position) as i32;
        let mut estimate = guess.clamp(0, total);
        if self.reaches(position, estimate) {
            while estimate < total && self.reaches(position, estimate + 1) {
                estimate += 1;
            }
            return estimate;
        }
        estimate -= 1;
        while estimate > 0 && !self.reaches(position, estimate) {
            estimate -= 1;
        }
        estimate
    }

    /// Every legal card for the seat to act, mapped to the N/S tricks for the
    /// rest of the hand (counting the trick in progress) after playing it.
    /// The per-card display: what each card is worth.
    ///
    /// Each card is solved with `value_from`, stepping out from the previous
    /// card's answer, since sibling cards usually land on the same total or
    /// one off. `guess` seeds the first card (say, the last decision's best);
    /// with none, the first card is binary searched. A guess only changes the
    /// order of the zero-window probes, never an answer. Measured against a
    /// binary search per card (bench_cards, 10 deals, tricks 1-3, one Search
    /// kept through the hand): identical values, 1.15x fewer nodes median
    /// (1.03x-1.80x), 1.14x less time.
    ///
    /// A card next to a lower one of the same hand, with no card in another
    /// hand or on the table between them, is worth what that one is (the
    /// search's own `distinct_moves`), so it is copied, not solved again.
    pub fn card_values(&mut self, position: &Position, mut guess: Option<i32>) -> Vec<(u32, i32)> {
        let mut out = Vec::new();
        let moves = position.moves();
        let mut table: u64 = 0;
        for i in 0..position.trick_len as usize {
            table |= 1u64 << position.trick[i];
        }
        let distinct = self.distinct_moves(&position.hands, position.to_act() as usize, moves, table);
        let mut last_in_suit = [0i32; 4];
        for card in cards_in(moves) {
            let suit = suit_of(card) as usize;
            if distinct & (1u64 << card) == 0 {
                out.push((card, last_in_suit[suit]));
                continue;
            }
            let (after, winner) = position.play(card, self.sh);
            let gained = match winner {
                Some(w) if NS_SEATS.contains(&w) => 1,
                _ => 0,
            };
            let rest = match guess {
                Some(g) => self.value_from(&after, g - gained),
                None => self.value(&after),
            };
            out.push((card, gained + rest));
            last_in_suit[suit] = gained + rest;
            guess = Some(gained + rest);
        }
        out
    }
}
