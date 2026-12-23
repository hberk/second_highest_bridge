//! The position the search works on: only the cards still in play, closed up.
//!
//! Each suit is a 16-bit lane of a word, clubs lowest, and a card is one bit:
//! the suit's lowest card in play is the lane's first bit, the next one its
//! second. Cards that have gone leave no gap, so positions whose cards rank
//! alike are the same words. That is the rank equivalence of
//! `bridge/solver/search.py` with no key to build. The cards of a trick keep
//! their places until it is over.

/// A suit's lane, where clubs have it.
pub const LANE: u64 = 0x1FFF;
/// All four lanes.
pub const LANES: u64 = LANE | LANE << 16 | LANE << 32 | LANE << 48;

/// The search answers "can N/S take this many tricks?" in one word: `YES` or
/// not, and in the lanes the region the answer rests on. A region is, in each
/// suit, a card and every one above it (or nothing). Whoever holds the cards
/// below it, the answer is the same: `search.rs` says why.
pub const YES: u64 = 1 << 63;

/// The lane a card is in.
#[inline(always)]
pub fn lane_of(card: u64) -> u64 {
    LANE << (card.trailing_zeros() & 48)
}

/// A card and every one above it in its suit.
#[inline(always)]
pub fn and_up(card: u64) -> u64 {
    lane_of(card) & card.wrapping_neg()
}

#[inline(always)]
pub fn lowest(cards: u64) -> u64 {
    cards & cards.wrapping_neg()
}

#[inline(always)]
pub fn highest(cards: u64) -> u64 {
    1 << (63 - cards.leading_zeros())
}

/// The cards a hand may play: the suit led if it has any.
#[inline(always)]
pub fn legal(hand: u64, led: u64) -> u64 {
    let follow = hand & led;
    if follow != 0 { follow } else { hand }
}

/// A position between tricks.
#[derive(Clone, Copy)]
pub struct Lanes {
    /// The cards East or West holds, and those South or West holds: the two
    /// bits of a seat's number (North 0, East 1, South 2, West 3).
    pub ew: u64,
    pub sw: u64,
    /// Every card in play.
    pub live: u64,
    /// How many cards each hand has of each suit, four bits apiece at
    /// 16 * suit + 4 * seat.
    pub shape: u64,
}

impl Lanes {
    pub fn new(hands: [u64; 4]) -> Self {
        let mut shape = 0;
        for suit in 0..4 {
            for (seat, hand) in hands.iter().enumerate() {
                let length = (hand >> (16 * suit) & LANE).count_ones() as u64;
                shape |= length << (16 * suit + 4 * seat);
            }
        }
        Lanes {
            ew: hands[1] | hands[3],
            sw: hands[2] | hands[3],
            live: hands[0] | hands[1] | hands[2] | hands[3],
            shape,
        }
    }

    #[inline(always)]
    pub fn hands(&self) -> [u64; 4] {
        [self.live & !(self.ew | self.sw), self.ew & !self.sw, self.sw & !self.ew, self.ew & self.sw]
    }

    #[inline(always)]
    pub fn owner(&self, card: u64) -> u32 {
        (self.ew & card != 0) as u32 | ((self.sw & card != 0) as u32) << 1
    }

    /// Is the card held by `seat`'s side?
    #[inline(always)]
    pub fn on_side(&self, card: u64, seat: u32) -> bool {
        (self.ew & card != 0) as u32 == seat & 1
    }

    /// The position after a trick: its cards gone, the gaps closed.
    #[inline(always)]
    pub fn without(&self, pile: &Pile) -> Lanes {
        let Lanes { mut ew, mut sw, mut live, shape } = *self;
        let mut cards = pile.cards;
        while cards != 0 {
            // The highest first: the ones below it haven't moved.
            let card = highest(cards);
            let up = and_up(card);
            ew ^= (ew ^ ew >> 1) & up;
            sw ^= (sw ^ sw >> 1) & up;
            live ^= (live ^ live >> 1) & up;
            cards ^= card;
        }
        Lanes { ew, sw, live, shape: shape - pile.counts }
    }
}

/// An answer about the position after a trick, for the one before it, where
/// the trick's `cards` were still in.
#[inline(always)]
pub fn with_trick(mut answer: u64, mut cards: u64) -> u64 {
    if answer & LANES == 0 {
        return answer;
    }
    while cards != 0 {
        let card = lowest(cards);
        // A card below the region pushes it up a place. One among the region's
        // cards joins them: they are only where they are with it there.
        let floor = lowest(answer & lane_of(card));
        if floor >= card {
            answer ^= floor;
        }
        cards ^= card;
    }
    answer
}

/// The cards on the table, and what decides the trick so far.
#[derive(Clone, Copy, Default)]
pub struct Pile {
    pub cards: u64,
    /// The same cards counted as in `Lanes::shape`.
    pub counts: u64,
    /// The lane of the suit led.
    pub led: u64,
    /// The lane of the suit that wins: trump once one is played.
    pub suit: u64,
    /// That suit's highest card, and its second highest (0 when there's one).
    pub top: u64,
    pub second: u64,
}

/// What wins a trick.
#[derive(Clone, Copy)]
pub struct Rule {
    /// The trump suit's lane, 0 at notrump.
    pub trump: u64,
    /// BELT's rule, the highest card wins. Otherwise the second highest does,
    /// or a card alone in the winning suit.
    pub highest: bool,
}

impl Rule {
    pub fn new(trump: Option<u32>, highest: bool) -> Self {
        Rule { trump: trump.map_or(0, |suit| LANE << (16 * suit)), highest }
    }

    /// The trick after `seat` plays `card`.
    #[inline(always)]
    pub fn play(&self, pile: &Pile, seat: u32, card: u64) -> Pile {
        let at = card.trailing_zeros() & 48;
        let mut next = *pile;
        next.cards |= card;
        next.counts += 1 << (at + 4 * seat);
        if pile.cards == 0 {
            next.led = LANE << at;
            next.suit = next.led;
            next.top = card;
        } else if card & pile.suit != 0 {
            if card > pile.top {
                next.top = card;
                next.second = pile.top;
            } else if card > pile.second {
                next.second = card;
            }
        } else if card & self.trump != 0 {
            next.suit = self.trump;
            next.top = card;
            next.second = 0;
        }
        next
    }

    /// The card that wins the trick as it stands.
    #[inline(always)]
    pub fn winner(&self, pile: &Pile) -> u64 {
        if self.highest || pile.second == 0 { pile.top } else { pile.second }
    }

    /// Of all the cards `seat` could add to the trick, those that would leave
    /// it with its side.
    #[inline(always)]
    pub fn winners(&self, at: &Lanes, pile: &Pile, seat: u32) -> u64 {
        let ours = |card: u64| if at.on_side(card, seat) { u64::MAX } else { 0 };
        // Below a card: every bit under it. Below no card: nothing.
        let below_top = pile.top - 1;
        let below_second = pile.second.saturating_sub(1);
        let stands = ours(self.winner(pile));
        let in_suit = if self.highest {
            !below_top | stands
        } else {
            // Over the top, the top becomes the second highest. Between the
            // two, the new card does. Under both, nothing changes.
            !below_top & ours(pile.top) | below_top & !below_second | below_second & ours(pile.second)
        };
        let ruff = if pile.suit != self.trump { self.trump } else { 0 };
        pile.suit & in_suit | !pile.suit & stands | ruff
    }

    /// Tricks N/S and E/W are sure of by the lengths alone, `leader` to lead.
    ///
    /// While one side has all the trumps, every trick with a trump in it is
    /// its own, and a hand with n of them is in n such tricks. If that side
    /// leads, or there is no trump suit, the leader can also run the suits
    /// nobody else has: a card alone in the winning suit wins, whatever its
    /// rank. Partner can only cut that short by having nothing but trumps
    /// left, and then those win the rest.
    #[inline(always)]
    pub fn sure(&self, shape: u64, leader: u32) -> (i32, i32) {
        /// One hand's lengths, North's place in each lane.
        const HAND: u64 = 0x000F_000F_000F_000F;
        const TOP: u64 = 0x8000_8000_8000_8000;
        let side = leader & 1;
        let (mut trumps, mut long) = (0, 0);
        if self.trump != 0 {
            let at = self.trump.trailing_zeros();
            // The longer trump holding of N/S (0) or E/W (1).
            let longer = |side: u32| (shape >> (at + 4 * side) & 15).max(shape >> (at + 4 * side + 8) & 15) as i32;
            let theirs = longer(side ^ 1);
            long = longer(side);
            if theirs != 0 {
                let sure = if long == 0 { theirs } else { 0 };
                return if side == 0 { (0, sure) } else { (sure, 0) };
            }
            trumps = 15 << at;
        }
        // The lanes where nobody but the leader has a card, by their top bit.
        // Fifteen bits plus fifteen ones carry into it unless they are all 0.
        let others = shape & !(HAND << (4 * leader));
        let alone = !((others & !TOP) + !TOP | others) & TOP;
        let runs = shape >> (4 * leader) & ((alone >> 15) * 15 | trumps);
        let run = ((runs & HAND).wrapping_mul(0x0001_0001_0001_0001) >> 48) as i32;
        let sure = run.max(long);
        if side == 0 { (sure, 0) } else { (0, sure) }
    }
}
