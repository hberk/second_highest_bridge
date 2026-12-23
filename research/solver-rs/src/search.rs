//! Exact double dummy search: can N/S take this many more tricks?
//!
//! Zero-window alpha-beta over the closed-up position in `lanes.rs`, with a
//! table between tricks (`table.rs`) and a learned card order (`order.rs`).
//! `bridge/solver/search.py` is the reference: the two search differently and
//! must always agree, here and on the frozen `tests/fixtures/endings.json`.
//!
//! # What an answer rests on
//!
//! Few cards ever matter by their rank. So every answer names its region: in
//! each suit a card and all those above it, or nothing. Any position with the
//! same lengths, leader, tricks left and holders of the region's cards has
//! the same answer, whoever holds the ones below, and one table entry serves
//! them all (partition search, Ginsberg 1996). Step by step:
//!
//! - A trick is decided by rank only if the winning suit fell twice. Then the
//!   winning card and all above it are in the region. A card below them is a
//!   low card, whichever it is.
//! - A card that works settles the position, with that card's region. In the
//!   other position the seat holds the same card, or a low one instead, since
//!   it is as long in the suit.
//! - When every card fails, the region is all of theirs together. A card of
//!   the other position is then one of the region's, the same in both, or a
//!   low card of a suit where a low card failed. Only the lowest of touching
//!   cards is tried, though, and they must still touch there: the region
//!   takes in the whole run (`whole_runs`).
//!
//! It also saves work on the spot: when a card fails and isn't in its own
//! region, no other card of the suit below that region does better.

use crate::bitstate::{cards_in, suit_mask, suit_of, tricks_available, Position, SecondHighest};
use crate::lanes::{and_up, highest, lane_of, legal, with_trick, Lanes, Pile, Rule, LANES, YES};
use crate::order::{Looks, Order, Pick, Turn};
use crate::table::{Spot, Table};

/// The most slots a `Search`'s table keeps by default: 2^25 of 32 bytes, 1 GB
/// (1.5 GB for the moment the last doubling copies).
///
/// Without a bound, one hard deal (challenge deal 197, every card scored)
/// took 8.9 GB and two at once swapped a 16 GB machine to a standstill. A
/// full table loses entries, which costs time, never a different answer:
/// `tests/fixture.rs` checks the fixture with tiny ones.
pub const MAX_TABLE_ENTRIES: usize = 1 << 25;

/// A trick being played: what stays the same until it is over.
struct Trick {
    at: Lanes,
    hands: [u64; 4],
    /// N/S are asked for `need` of the `left` tricks, this one included.
    need: i32,
    left: i32,
    looks: Looks,
}

/// A decision to search from, at any point of a trick.
pub(crate) struct Decision {
    /// The cards on the table are still in their hands.
    at: Lanes,
    pile: Pile,
    played: u32,
    pub(crate) seat: u32,
    pub(crate) left: i32,
}

impl Decision {
    fn new(position: &Position, rule: &Rule) -> Self {
        let trick = &position.trick[..position.trick_len as usize];
        let seats = (0..4).map(|i| (position.leader + i) % 4);
        let mut held = position.hands;
        for (seat, card) in seats.clone().zip(trick) {
            held[seat as usize] |= 1 << card;
        }
        let all = held[0] | held[1] | held[2] | held[3];
        let place = |card: u32| -> u64 {
            let below = all & suit_mask(suit_of(card)) & ((1 << card) - 1);
            1 << (16 * suit_of(card) + below.count_ones())
        };
        let at = Lanes::new(held.map(|hand| cards_in(hand).fold(0, |lanes, card| lanes | place(card))));
        let pile = seats.zip(trick).fold(Pile::default(), |pile, (seat, &card)| rule.play(&pile, seat, place(card)));
        Decision { at, pile, played: position.trick_len, seat: position.to_act(), left: tricks_available(position) as i32 }
    }

    fn legal(&self) -> u64 {
        legal(self.at.hands()[self.seat as usize], self.pile.led)
    }

    /// The cards worth telling apart: the lowest of each touching run.
    pub(crate) fn cards(&self) -> Vec<u64> {
        let legal = self.legal();
        cards_in(legal & !(legal << 1)).map(|bit| 1 << bit).collect()
    }

    /// The legal cards of `position`, which this decision came from, each with
    /// the place in `cards` of the one that stands for it.
    pub(crate) fn stand_ins(&self, position: &Position) -> Vec<(u32, usize)> {
        let legal = self.legal();
        let mut runs = 0;
        cards_in(position.moves())
            .zip(cards_in(legal))
            .map(|(card, bit)| {
                runs += (legal << 1 >> bit & 1 == 0) as usize;
                (card, runs - 1)
            })
            .collect()
    }
}

/// The places in `cards` that an answer about card `i` holds for: `i`, and if
/// its rank didn't matter every card of its suit whose rank doesn't either.
pub(crate) fn same_answer(cards: &[u64], i: usize, answer: u64) -> impl Iterator<Item = usize> {
    let low = lane_of(cards[i]) & !answer;
    let low = if cards[i] & low != 0 { low } else { cards[i] };
    cards.iter().enumerate().filter(move |&(_, &card)| card & low != 0).map(|(j, _)| j)
}

/// The next number of tricks to ask for when the answer is in `low..=high`:
/// outward from a guess, or halving without one.
pub(crate) fn next_ask(guess: Option<i32>, low: i32, high: i32) -> i32 {
    guess.map_or((low + high + 1) / 2, |guess| guess.clamp(low + 1, high))
}

/// The region with the whole of any touching run of `cards` it cuts into.
#[inline(always)]
fn whole_runs(mut region: u64, cards: u64) -> u64 {
    loop {
        let floors = region & !(region << 1) & cards;
        let below = floors >> 1 & cards;
        if below == 0 {
            return region;
        }
        region |= below;
    }
}

pub struct Search {
    rule: Rule,
    table: Table,
    order: Order,
    /// Cards chosen: how much was searched.
    pub nodes: u64,
    /// Table lookups, and the ones that settled the question.
    pub probes: u64,
    pub hits: u64,
    /// Times a full bucket lost an entry to a new one.
    pub clears: u64,
}

impl Search {
    /// A search under the rule `sh` was built for.
    pub fn new(trump: Option<u32>, sh: &SecondHighest) -> Self {
        Self::with_limit(trump, sh, MAX_TABLE_ENTRIES)
    }

    /// A search whose table holds at most `limit` slots (rounded up to a power
    /// of two, at least a bucket). It starts small and doubles as it fills.
    pub fn with_limit(trump: Option<u32>, sh: &SecondHighest, limit: usize) -> Self {
        Self::with_table(trump, sh, Table::new(limit, false))
    }

    /// As `with_limit`, but every slot is there from the start, so memory
    /// never passes the final size. For the browser.
    pub fn preallocated(trump: Option<u32>, sh: &SecondHighest, limit: usize) -> Self {
        Self::with_table(trump, sh, Table::new(limit, true))
    }

    fn with_table(trump: Option<u32>, sh: &SecondHighest, table: Table) -> Self {
        let rule = Rule::new(trump, sh.is_highest());
        Search { rule, table, order: Order::new(), nodes: 0, probes: 0, hits: 0, clears: 0 }
    }

    /// Go on with another trump suit: an empty table, the learned order kept.
    pub fn set_trump(&mut self, trump: Option<u32>) {
        self.rule = Rule::new(trump, self.rule.highest);
        self.table.clear();
    }

    /// Entries in the table.
    pub fn table_len(&self) -> usize {
        self.table.len()
    }

    // ── Entry points ────────────────────────────────────────────────────

    /// Can N/S take at least `need` tricks from this position?
    pub fn reaches(&mut self, position: &Position, need: i32) -> bool {
        let from = self.decision(position);
        self.makes(&from, need)
    }

    /// Tricks N/S take with perfect play by both sides.
    pub fn value(&mut self, position: &Position) -> i32 {
        self.tricks(position, None)
    }

    /// The same, asking around a first guess, which only saves time.
    pub fn value_from(&mut self, position: &Position, guess: i32) -> i32 {
        self.tricks(position, Some(guess))
    }

    fn tricks(&mut self, position: &Position, guess: Option<i32>) -> i32 {
        let from = self.decision(position);
        let (mut low, mut high) = (0, from.left);
        while low < high {
            let need = next_ask(guess, low, high);
            if self.makes(&from, need) {
                low = need;
            } else {
                high = need - 1;
            }
        }
        low
    }

    /// Every legal card for the seat to act, with N/S's tricks for the rest
    /// of the hand (the trick in progress included) after it.
    ///
    /// Each card is asked about around the last one's answer, since a hand's
    /// cards mostly land on the same total or one off. `guess` seeds the first
    /// (say, the last decision's best). No guess changes a value.
    pub fn card_values(&mut self, position: &Position, mut guess: Option<i32>) -> Vec<(u32, i32)> {
        let from = self.decision(position);
        let cards = from.cards();
        // The fewest and most tricks each card can still be worth.
        let mut range = vec![(0, from.left); cards.len()];
        for i in 0..cards.len() {
            while range[i].0 < range[i].1 {
                let need = next_ask(guess, range[i].0, range[i].1);
                let answer = self.ask(&from, cards[i], need);
                for j in same_answer(&cards, i, answer) {
                    let (low, high) = &mut range[j];
                    if answer & YES != 0 {
                        *low = need.max(*low);
                    } else {
                        *high = (need - 1).min(*high);
                    }
                }
            }
            guess = Some(range[i].0);
        }
        from.stand_ins(position).into_iter().map(|(card, i)| (card, range[i].0)).collect()
    }

    pub(crate) fn decision(&self, position: &Position) -> Decision {
        Decision::new(position, &self.rule)
    }

    fn makes(&mut self, from: &Decision, need: i32) -> bool {
        if need <= 0 || need > from.left {
            return need <= 0;
        }
        let answer = match from.played {
            0 => self.reach(from.at, from.seat, need, from.left),
            played => self.finish(from, from.pile, from.seat, played, need),
        };
        answer & YES != 0
    }

    /// Can N/S take `need` tricks once the seat to act plays `card`?
    pub(crate) fn ask(&mut self, from: &Decision, card: u64, need: i32) -> u64 {
        if need <= 0 || need > from.left {
            return if need <= 0 { YES } else { 0 };
        }
        let pile = self.rule.play(&from.pile, from.seat, card);
        self.finish(from, pile, (from.seat + 1) % 4, from.played + 1, need)
    }

    /// The rest of a trick that `played` cards are down to, `seat` next.
    #[inline(never)]
    fn finish(&mut self, from: &Decision, pile: Pile, seat: u32, played: u32, need: i32) -> u64 {
        let mut trick = Trick { at: from.at, hands: from.at.hands(), need, left: from.left, looks: [0; 16] };
        match played {
            1 => self.play::<1>(&mut trick, seat, pile),
            2 => self.play::<2>(&mut trick, seat, pile),
            3 => self.play::<3>(&mut trick, seat, pile),
            _ => self.after(&trick, &pile),
        }
    }

    // ── The search ──────────────────────────────────────────────────────

    /// Between tricks: can N/S take `need` of the `left` tricks? Asked only
    /// when the count alone doesn't say, 1 <= need <= left.
    pub(crate) fn reach(&mut self, at: Lanes, leader: u32, need: i32, left: i32) -> u64 {
        if left == 1 {
            return self.last_trick(&at, leader);
        }
        let (ns, ew) = self.rule.sure(at.shape, leader);
        if need <= ns {
            return YES;
        }
        if need > left - ew {
            return 0;
        }
        self.probes += 1;
        let spot = Spot::new(&at, leader, left);
        if let Some(answer) = self.table.get(&at, &spot, need) {
            self.hits += 1;
            return answer;
        }
        let mut trick = Trick { at, hands: at.hands(), need, left, looks: [0; 16] };
        let answer = self.play::<0>(&mut trick, leader, Pile::default());
        self.clears += self.table.put(&at, &spot, answer, need, left) as u64;
        answer
    }

    /// One card each: the last trick plays itself.
    #[inline(always)]
    fn last_trick(&self, at: &Lanes, leader: u32) -> u64 {
        let trumps = at.live & self.rule.trump;
        let suit = if trumps != 0 { trumps } else { at.live & lane_of(at.hands()[leader as usize & 3]) };
        let top = highest(suit);
        let rest = suit ^ top;
        let winner = if self.rule.highest || rest == 0 { top } else { highest(rest) };
        let ranks = if rest == 0 { 0 } else { and_up(winner) };
        ranks | if at.on_side(winner, 0) { YES } else { 0 }
    }

    /// The trick from its `LEN`th card on (0 is the lead), `seat` to play it.
    #[inline(always)]
    fn play<const LEN: u32>(&mut self, trick: &mut Trick, seat: u32, pile: Pile) -> u64 {
        self.nodes += 1;
        let hand = trick.hands[seat as usize & 3];
        let legal = legal(hand, pile.led);
        // The answer this seat is after.
        let goal = if seat & 1 == 0 { YES } else { 0 };
        let mut open = legal & !(hand << 1);
        let mut region = 0;
        let mut first: Option<Pick> = None;
        let mut winners = 0;
        loop {
            // The last card left needs no choosing.
            let pick = if open & (open - 1) == 0 {
                None
            } else {
                if LEN > 0 && first.is_none() {
                    winners = self.rule.winners(&trick.at, &pile, seat);
                }
                let turn = Turn { at: &trick.at, pile: &pile, seat, winners };
                Some(self.order.pick::<LEN>(&self.rule, &turn, &mut trick.looks, open))
            };
            let card = pick.map_or(open, |pick| pick.card);
            let next = self.rule.play(&pile, seat, card);
            let left_hand = (seat + 1) & 3;
            let answer = match LEN {
                0 => self.play::<1>(trick, left_hand, next),
                1 => self.play::<2>(trick, left_hand, next),
                2 => self.play::<3>(trick, left_hand, next),
                _ => self.after(trick, &next),
            };
            if answer & YES == goal {
                if let Some(tried) = first {
                    let turn = Turn { at: &trick.at, pile: &pile, seat, winners };
                    let worked = Order::weigh::<LEN>(&self.rule, &turn, &mut trick.looks, card);
                    self.order.learn(&tried, &worked);
                }
                return answer;
            }
            region |= answer;
            open ^= card;
            if card & answer == 0 {
                open &= answer | !lane_of(card);
            }
            if open == 0 {
                return whole_runs(region & LANES, legal) | goal ^ YES;
            }
            first = first.or(pick);
        }
    }

    /// The rest of the hand once the trick's four cards are down.
    #[inline(always)]
    fn after(&mut self, trick: &Trick, pile: &Pile) -> u64 {
        let winner = self.rule.winner(pile);
        let need = trick.need - trick.at.on_side(winner, 0) as i32;
        let left = trick.left - 1;
        let answer = if need <= 0 {
            YES
        } else if need > left {
            0
        } else {
            with_trick(self.reach(trick.at.without(pile), trick.at.owner(winner), need, left), pile.cards)
        };
        if pile.second != 0 { answer | and_up(winner) } else { answer }
    }
}
