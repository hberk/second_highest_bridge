//! Which card to try first, learned while the search runs.
//!
//! One card that works settles a position, so a right first guess costs one
//! card and a wrong one can cost them all. A card's score is two weights:
//! one looked up by the lengths of its suit round the table, one by who holds
//! the suit's top four cards, each with the card's rank and what it does to
//! the trick. When the first card tried fails and a later one works, the
//! weights of the one that worked go up by one and the first card's go down
//! (a perceptron). They order the cards and nothing else, so they can't
//! change an answer, and they fit themselves to the rule, the strain and the
//! kind of deal at hand.

use crate::lanes::{lowest, Lanes, Pile, Rule, LANE};

/// What each suit looks like from each seat, worked out when first asked for:
/// at seat + 4 * suit.
pub type Looks = [u32; 16];

/// A card to try, and where its two weights are.
#[derive(Clone, Copy)]
pub struct Pick {
    pub card: u64,
    lengths: usize,
    tops: usize,
}

pub struct Order {
    lengths: Box<[i16; 1 << 14]>,
    tops: Box<[i16; 1 << 16]>,
}

/// The seat about to play the `LEN`th card (0 is the lead), and what it sees.
pub struct Turn<'a> {
    pub at: &'a Lanes,
    pub pile: &'a Pile,
    pub seat: u32,
    /// The cards that win the trick so far for the seat's side.
    pub winners: u64,
}

impl Order {
    pub fn new() -> Self {
        Order { lengths: Box::new([0; 1 << 14]), tops: Box::new([0; 1 << 16]) }
    }

    /// The best of `cards`, of which there is at least one.
    #[inline(always)]
    pub fn pick<const LEN: u32>(&self, rule: &Rule, turn: &Turn, looks: &mut Looks, cards: u64) -> Pick {
        let mut best = Pick { card: 0, lengths: 0, tops: 0 };
        let mut most = i32::MIN;
        let mut rest = cards;
        while rest != 0 {
            let card = lowest(rest);
            rest ^= card;
            let pick = Self::weigh::<LEN>(rule, turn, looks, card);
            let score = self.lengths[pick.lengths] as i32 + self.tops[pick.tops] as i32;
            if score > most {
                (best, most) = (pick, score);
            }
        }
        best
    }

    /// `worked` did what `tried`, the first guess, failed to do.
    #[inline(always)]
    pub fn learn(&mut self, tried: &Pick, worked: &Pick) {
        let add = |weight: &mut i16, by| *weight = weight.saturating_add(by);
        add(&mut self.lengths[worked.lengths], 1);
        add(&mut self.tops[worked.tops], 1);
        add(&mut self.lengths[tried.lengths], -1);
        add(&mut self.tops[tried.tops], -1);
    }

    #[inline(always)]
    pub fn weigh<const LEN: u32>(rule: &Rule, turn: &Turn, looks: &mut Looks, card: u64) -> Pick {
        let place = card.trailing_zeros();
        let look = look(turn.at, looks, turn.seat, place & 48);
        let above = (look >> 16 & 15) - 1 - (place & 15);
        let wins = (card & turn.winners != 0) as u32;
        let trump = (card & rule.trump != 0) as u32;
        let part = if LEN == 0 {
            trump
        } else {
            let follows = (card & turn.pile.led != 0) as u32;
            follows * 2 + (card & (turn.pile.suit | rule.trump) != 0) as u32
        };
        let lengths = look & 0xFF | above.min(3) << 8 | wins << 10 | trump << 11 | LEN << 12;
        let tops = look >> 8 & 0xFF | above.min(4) << 8 | wins << 11 | part << 12 | LEN << 14;
        Pick { card, lengths: lengths as usize & 0x3FFF, tops: tops as usize & 0xFFFF }
    }
}

/// A suit (its lane starts at `at`) from a seat: the four hands' lengths from
/// the seat round, up to 3 (8 bits), who holds its top four cards, counted
/// from the seat too (8 bits), and how many cards are in play (4 bits).
#[inline(always)]
fn look(lanes: &Lanes, looks: &mut Looks, seat: u32, at: u32) -> u32 {
    let slot = &mut looks[(seat | at >> 2) as usize & 15];
    if *slot != 0 {
        return *slot;
    }
    let shape = (lanes.shape >> at & 0xFFFF) as u32;
    let cards = shape.wrapping_mul(0x1111) >> 12 & 15;
    // From the seat round, each length cut to 3, then its two bits packed.
    let round = (shape >> (4 * seat) | shape << (16 - 4 * seat)) & 0xFFFF;
    let capped = (round | ((round >> 2 | round >> 3) & 0x1111) * 3) & 0x3333;
    let pairs = (capped | capped >> 2) & 0x0F0F;
    let lengths = (pairs | pairs >> 4) & 0xFF;
    // The top four's owners, a bit in each of two words. Counting from
    // another seat adds to the owner's number, modulo 4.
    let held = if cards >= 4 { 15 } else { 0xF0 >> cards & 15 };
    let ew = ((lanes.ew >> at & LANE) << 4 >> cards) as u32 & 15;
    let sw = ((lanes.sw >> at & LANE) << 4 >> cards) as u32 & 15;
    let (first, second) = match seat {
        0 => (ew, sw),
        1 => (held ^ ew, held ^ ew ^ sw),
        2 => (ew, held ^ sw),
        _ => (held ^ ew, ew ^ sw),
    };
    // The top bit marks it as worked out.
    *slot = lengths | (first | second << 4) << 8 | cards << 16 | 1 << 31;
    *slot
}
