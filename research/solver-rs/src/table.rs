//! The transposition table: bounds on N/S's tricks, each entry for every
//! position whose cards are held alike where it mattered.
//!
//! An entry has the hands' lengths, the leader and the tricks left in full,
//! but who holds which card only within a region (`lanes::YES`). A lookup
//! can't know which regions are stored, so an entry's bucket comes from what
//! they have in common: the owners of the top three cards of every suit whose
//! top three (or all it has) are in the region. `sets` remembers, for the
//! lengths, which sets of suits that has been so far, and a lookup goes
//! through those, about two buckets.

use crate::lanes::{Lanes, LANE, LANES, YES};

/// Slots in one bucket.
const WAYS: usize = 8;

/// The slots a table starts with, and grows from by doubling.
const FIRST_SLOTS: usize = 1 << 16;

/// The lengths, leader and tricks left in an entry's first word. Above them
/// are the bounds: the fewest tricks N/S take, then the most.
const KEY: u64 = (1 << 54) - 1;
const LOW: u32 = 54;
const HIGH: u32 = 58;

/// The first word again, then who holds the region's cards (`Lanes::ew` and
/// `sw` within it), then the region. A free slot is all zeros.
type Entry = [u64; 4];

/// The lanes of each set of suits, clubs the first bit.
const SUITS: [u64; 16] = {
    let mut lanes = [0; 16];
    let mut set = 0;
    while set < 16 {
        let mut suit = 0;
        while suit < 4 {
            if set >> suit & 1 != 0 {
                lanes[set] |= LANE << (16 * suit);
            }
            suit += 1;
        }
        set += 1;
    }
    lanes
};

/// MurmurHash3's finaliser, near enough: the words hashed are packed by suit,
/// so every bit has to reach the low ones an index is taken from.
#[inline(always)]
fn mix(mut h: u64) -> u64 {
    h = h.wrapping_mul(0xFF51_AFD7_ED55_8CCD);
    h ^= h >> 32;
    h = h.wrapping_mul(0xC4CE_B9FE_1A85_EC53);
    h ^ h >> 29
}

/// Each suit's top three cards in play.
#[inline(always)]
fn top_three(live: u64) -> u64 {
    live & !(live >> 3)
}

/// The suits whose top three, `tops`, are all in the region.
#[inline(always)]
fn fixed(tops: u64, region: u64) -> usize {
    let mut set = 0;
    for suit in 0..4 {
        let lane = LANE << (16 * suit);
        set |= ((tops & lane != 0 && tops & lane & !region == 0) as usize) << suit;
    }
    set
}

/// A position's place in the table, for the lookup and the store after it.
pub struct Spot {
    key: u64,
    hash: u64,
    tops: u64,
}

impl Spot {
    #[inline(always)]
    pub fn new(at: &Lanes, leader: u32, left: i32) -> Self {
        // Every hand has `left` cards, so three suits' lengths give the fourth's.
        let key = at.shape & 0xFFFF_FFFF_FFFF | (left as u64) << 48 | (leader as u64) << 52;
        Spot { key, hash: mix(key), tops: top_three(at.live) }
    }
}

pub struct Table {
    slots: Vec<Entry>,
    /// By the lengths' hash: the sets of suits (a bit each) their entries fix.
    sets: Vec<u16>,
    limit: usize,
    len: usize,
}

impl Table {
    /// A table of at most `limit` slots, a power of two. With `whole` they are
    /// all there from the start: growing copies, which for a moment takes one
    /// and a half times the final size.
    pub fn new(limit: usize, whole: bool) -> Self {
        let limit = limit.max(WAYS).next_power_of_two();
        let slots = if whole { limit } else { FIRST_SLOTS.min(limit) };
        let mut table = Table { slots: Vec::new(), sets: Vec::new(), limit, len: 0 };
        table.empty(slots);
        table
    }

    fn empty(&mut self, slots: usize) {
        self.slots = vec![[0; 4]; slots];
        self.sets = vec![0; (slots / 4).max(1 << 14)];
        self.len = 0;
    }

    /// Forget every entry.
    pub fn clear(&mut self) {
        self.slots.fill([0; 4]);
        self.sets.fill(0);
        self.len = 0;
    }

    /// Entries stored.
    pub fn len(&self) -> usize {
        self.len
    }

    #[inline(always)]
    fn sets_at(&self, hash: u64) -> usize {
        (hash >> 40) as usize & (self.sets.len() - 1)
    }

    /// The first slot of the bucket for entries that fix the top cards of
    /// `set`'s suits, held as `ew` and `sw` have them.
    #[inline(always)]
    fn bucket(&self, hash: u64, set: usize, tops: u64, ew: u64, sw: u64) -> usize {
        let cards = tops & SUITS[set & 15];
        let mixed = mix(hash ^ ew & cards ^ (sw & cards).rotate_left(29) ^ (set as u64) << 13);
        mixed as usize & (self.slots.len() - WAYS)
    }

    /// Can N/S take `need` tricks? Some entry's answer, if one settles it.
    #[inline(always)]
    pub fn get(&mut self, at: &Lanes, spot: &Spot, need: i32) -> Option<u64> {
        let mut sets = self.sets[self.sets_at(spot.hash)];
        while sets != 0 {
            let start = self.bucket(spot.hash, sets.trailing_zeros() as usize, spot.tops, at.ew, at.sw);
            sets &= sets - 1;
            let bucket = &mut self.slots[start..start + WAYS];
            for i in 0..WAYS {
                let [word, ew, sw, region] = bucket[i];
                if ((ew ^ at.ew) | (sw ^ at.sw)) & region != 0 || (word ^ spot.key) & KEY != 0 {
                    if word == 0 {
                        break;
                    }
                    continue;
                }
                let answer = if need <= (word >> LOW & 15) as i32 {
                    region | YES
                } else if need > (word >> HIGH) as i32 {
                    region
                } else {
                    continue;
                };
                // Entries in use move to the front; the last is the one lost.
                if i > 0 {
                    bucket.swap(i, i - 1);
                }
                return Some(answer);
            }
        }
        None
    }

    /// Store an answer. True when a full bucket lost another entry to it,
    /// which costs time if it is needed again, never a different answer.
    pub fn put(&mut self, at: &Lanes, spot: &Spot, answer: u64, need: i32, left: i32) -> bool {
        if self.len * 2 >= self.slots.len() && self.slots.len() < self.limit {
            self.grow();
        }
        let region = answer & LANES;
        let (mut low, mut high) = if answer & YES != 0 { (need, left) } else { (0, need - 1) };
        let set = fixed(spot.tops, region);
        let sets = self.sets_at(spot.hash);
        self.sets[sets] |= 1 << set;
        let start = self.bucket(spot.hash, set, spot.tops, at.ew, at.sw);
        let bucket = &mut self.slots[start..start + WAYS];
        let (ew, sw) = (at.ew & region, at.sw & region);
        // Its own slot if the region has one, else the front, and the rest
        // move back into the first free slot or over the last.
        let mut end = WAYS - 1;
        for (i, slot) in bucket.iter().enumerate() {
            if slot[0] == 0 {
                end = i;
                break;
            }
            if slot[1..] == [ew, sw, region] && (slot[0] ^ spot.key) & KEY == 0 {
                low = low.max((slot[0] >> LOW & 15) as i32);
                high = high.min((slot[0] >> HIGH) as i32);
                bucket[i][0] = spot.key | (low as u64) << LOW | (high as u64) << HIGH;
                return false;
            }
        }
        let lost = bucket[end][0] != 0;
        self.len += !lost as usize;
        bucket.copy_within(..end, 1);
        bucket[0] = [spot.key | (low as u64) << LOW | (high as u64) << HIGH, ew, sw, region];
        lost
    }

    /// Double the slots. Each bucket splits between two, so nothing is lost.
    #[cold]
    pub(crate) fn grow(&mut self) {
        let old = std::mem::take(&mut self.slots);
        let len = self.len;
        self.empty(old.len() * 2);
        self.len = len;
        for entry in old.into_iter().filter(|entry| entry[0] != 0) {
            let [word, ew, sw, region] = entry;
            // The position as far as its place depends on it.
            let left = word >> 48 & 15;
            let mut shape = word & 0xFFFF_FFFF_FFFF;
            for seat in 0..4 {
                let held: u64 = (0..3).map(|suit| shape >> (16 * suit + 4 * seat) & 15).sum();
                shape |= (left - held) << (48 + 4 * seat);
            }
            let live = (0..4).fold(0, |live, suit| {
                let cards: u64 = (0..4).map(|seat| shape >> (16 * suit + 4 * seat) & 15).sum();
                live | ((1 << cards) - 1) << (16 * suit)
            });
            let (hash, tops) = (mix(word & KEY), top_three(live));
            let set = fixed(tops, region);
            let sets = self.sets_at(hash);
            self.sets[sets] |= 1 << set;
            let start = self.bucket(hash, set, tops, ew, sw);
            let free = self.slots[start..start + WAYS].iter().position(|slot| slot[0] == 0);
            self.slots[start + free.expect("a bucket splits in two")] = entry;
        }
    }
}
