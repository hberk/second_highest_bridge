//! The robots' sampled decision: the cards that take the most tricks over
//! several layouts of the unseen cards, without solving the ones that don't.

use crate::bitstate::Position;
use crate::lanes::YES;
use crate::search::{next_ask, same_answer, Decision, Search};
use std::cmp::Reverse;

/// How a card does in one layout: the tricks it is known to fall short of the
/// layout's best, and whether that is all of it.
#[derive(Clone, Copy, Default, PartialEq)]
struct Mark {
    short: i32,
    exact: bool,
}

impl Search {
    /// The mover's best cards over several `layouts` of one decision, as a
    /// mask: the cards of `among` (the illegal ones left out) whose tricks for
    /// the mover's side, added up over the layouts, tie for the most. What
    /// adding up `card_values` gives.
    ///
    /// The layouts share the trick so far, the mover's hand and the cards that
    /// are out (only who holds them differs), so the legal cards and their
    /// touching runs are the same in each.
    ///
    /// It is a race on how far each card falls short of the best of them in
    /// each layout, added up. A total only grows, so the card with the
    /// smallest so far is always the one to ask about, and once it is through
    /// every layout, any card with a larger one is out for good, wherever it
    /// got to. A card's next question goes to the layout where the most cards
    /// have fallen short, the likeliest to show the same of it.
    pub fn best_cards(&mut self, layouts: &[Position], among: u64) -> u64 {
        let Some(position) = layouts.first() else { return 0 };
        let layouts: Vec<Decision> = layouts.iter().map(|p| self.decision(p)).collect();
        let runs = layouts[0].cards();
        let mut cards: Vec<u64> = Vec::new();
        // Each card asked about, with the place in `cards` of its stand-in.
        let mut asked: Vec<(u32, usize)> = Vec::new();
        for (card, run) in layouts[0].stand_ins(position) {
            if among >> card & 1 != 0 {
                if cards.last() != Some(&runs[run]) {
                    cards.push(runs[run]);
                }
                asked.push((card, cards.len() - 1));
            }
        }
        if cards.len() <= 1 {
            return among & position.moves();
        }
        let mut marks = vec![vec![Mark::default(); layouts.len()]; cards.len()];
        // The mover's side's best in each layout looked at, in order.
        let mut tops: Vec<i32> = Vec::with_capacity(layouts.len());
        let least = loop {
            // Each card's total so far, and the layouts it is through.
            let totals: Vec<(i32, usize)> = marks
                .iter()
                .map(|row| (row.iter().map(|m| m.short).sum(), row.iter().filter(|m| m.exact).count()))
                .collect();
            let least = totals.iter().filter(|t| t.1 == layouts.len()).map(|t| t.0).min();
            let behind = |i: &usize| totals[*i].1 < layouts.len() && least.is_none_or(|least| totals[*i].0 <= least);
            // The furthest along, among equal totals.
            let rank = |i: &usize| (totals[*i].0, Reverse(totals[*i].1));
            let Some(i) = (0..cards.len()).filter(behind).min_by_key(rank) else { break least };

            let fallen = |j: &usize| (marks.iter().filter(|row| row[*j].short > 0).count(), Reverse(*j));
            if let Some(j) = (0..tops.len()).filter(|&j| !marks[i][j].exact).max_by_key(fallen) {
                let mark = marks[i][j];
                let (takes, answer) = self.takes(&layouts[j], cards[i], tops[j] - mark.short);
                if takes {
                    marks[i][j].exact = true;
                } else {
                    for x in same_answer(&cards, i, answer).filter(|&x| marks[x][j] == mark).collect::<Vec<_>>() {
                        marks[x][j].short += 1;
                    }
                }
            } else {
                // Through every layout looked at: on to the next, this card first.
                let mut order: Vec<usize> = (0..cards.len()).collect();
                order.sort_by_key(|x| (*x != i, rank(x)));
                let (top, range) = self.top(&layouts[tops.len()], &cards, order, tops.last().copied());
                for (row, (low, high)) in marks.iter_mut().zip(range) {
                    row[tops.len()] = Mark { short: (top - high).max(0), exact: low == top };
                }
                tops.push(top);
            }
        };
        let best = |i: usize| marks[i].iter().all(|m| m.exact) && Some(marks[i].iter().map(|m| m.short).sum()) == least;
        asked.into_iter().filter(|&(_, i)| best(i)).fold(0, |mask, (card, _)| mask | 1 << card)
    }

    /// The most tricks the mover's side takes in a layout with one of `cards`,
    /// and for each the fewest and the most as far as finding that out showed.
    /// `order` says which cards to ask about first.
    fn top(&mut self, from: &Decision, cards: &[u64], mut order: Vec<usize>, guess: Option<i32>) -> (i32, Vec<(i32, i32)>) {
        let mut range = vec![(0, from.left); cards.len()];
        let (mut low, mut high) = (0, from.left);
        while low < high {
            let tricks = next_ask(guess, low, high);
            let mut found = None;
            for (place, &i) in order.iter().enumerate() {
                if range[i].1 < tricks {
                    continue;
                }
                let (takes, answer) = self.takes(from, cards[i], tricks);
                if takes {
                    range[i].0 = tricks;
                    found = Some(place);
                    break;
                }
                for j in same_answer(cards, i, answer) {
                    range[j].1 = range[j].1.min(tricks - 1);
                }
            }
            match found {
                // The card that got there is the first to ask about more.
                Some(place) => {
                    order[..=place].rotate_right(1);
                    low = tricks;
                }
                None => high = tricks - 1,
            }
        }
        (low, range)
    }

    /// Does the mover's side take `tricks` or more with this card? And the
    /// answer, for its region.
    fn takes(&mut self, from: &Decision, card: u64, tricks: i32) -> (bool, u64) {
        let ns = from.seat % 2 == 0;
        // E/W take `tricks` when N/S can't have one more than the rest.
        let need = if ns { tricks } else { from.left - tricks + 1 };
        let answer = self.ask(from, card, need);
        ((answer & YES != 0) == ns, answer)
    }
}
