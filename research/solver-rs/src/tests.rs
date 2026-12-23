//! The search against the plainest solver there is, on random small deals.
//! What makes it fast (shared table entries, regions, sure tricks, skipped
//! cards) is exactly what could make it wrong, so most checks keep one
//! `Search` over many deals, half of them in two suits only, where entries
//! are shared all the time.

use crate::bitstate::{cards_in, legal_moves, resolve, Position, SecondHighest, NS_SEATS};
use crate::lanes::{lane_of, Lanes, Pile, Rule, YES};
use crate::search::Search;
use crate::table::{Spot, Table};
use std::collections::HashMap;

struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % n as u64) as usize
    }

    fn shuffle<T>(&mut self, items: &mut [T]) {
        for i in (1..items.len()).rev() {
            items.swap(i, self.below(i + 1));
        }
    }

    /// Four hands of `size` cards, every other time from two suits only.
    fn hands(&mut self, size: usize) -> [u64; 4] {
        let first = self.below(3) as u32 * 13;
        let mut deck: Vec<u32> = if self.below(2) == 0 { (0..52).collect() } else { (first..first + 26).collect() };
        self.shuffle(&mut deck);
        [0, 1, 2, 3].map(|seat| deck[seat * size..][..size].iter().fold(0, |hand, card| hand | 1 << card))
    }

    /// The same, somewhere in its first trick.
    fn position(&mut self, size: usize, trump: Option<u32>, sh: &SecondHighest) -> Position {
        let mut position = Position::new(self.hands(size), self.below(4) as u32, trump);
        for _ in 0..self.below(4) {
            let moves: Vec<u32> = cards_in(position.moves()).collect();
            position = position.play(moves[self.below(moves.len())], sh).0;
        }
        position
    }
}

/// Tries every card of every position, by the rules in `bitstate.rs`, and
/// remembers exact positions between tricks. Good for five cards a hand.
struct Plain<'a> {
    sh: &'a SecondHighest,
    seen: HashMap<([u64; 4], u32), i32>,
}

impl<'a> Plain<'a> {
    fn new(sh: &'a SecondHighest) -> Self {
        Plain { sh, seen: HashMap::new() }
    }

    /// N/S's tricks from here with each legal card.
    fn cards(&mut self, position: &Position) -> Vec<(u32, i32)> {
        cards_in(position.moves())
            .map(|card| {
                let (after, winner) = position.play(card, self.sh);
                (card, winner.is_some_and(|w| NS_SEATS.contains(&w)) as i32 + self.value(&after))
            })
            .collect()
    }

    fn value(&mut self, position: &Position) -> i32 {
        let key = (position.hands, position.leader);
        if position.trick_len == 0 {
            if let Some(&value) = self.seen.get(&key) {
                return value;
            }
        }
        let cards = self.cards(position).into_iter().map(|(_, tricks)| tricks);
        let ns = NS_SEATS.contains(&position.to_act());
        let value = if ns { cards.max() } else { cards.min() }.unwrap_or(0);
        if position.trick_len == 0 {
            self.seen.insert(key, value);
        }
        value
    }
}

fn rules() -> [SecondHighest; 2] {
    [SecondHighest::build(), SecondHighest::build_highest()]
}

const STRAINS: [Option<u32>; 5] = [Some(0), Some(1), Some(2), Some(3), None];

/// The closed-up lanes as a deal: each suit's cards from the deuce up.
fn position_of(at: &Lanes, leader: u32, trump: Option<u32>) -> Position {
    let cards = |hand: u64| cards_in(hand).fold(0, |cards, bit| cards | 1 << (bit / 16 * 13 + bit % 16));
    Position::new(at.hands().map(cards), leader, trump)
}

/// A random deal of `size` cards a hand, closed up.
fn lanes(random: &mut Random, size: usize) -> Lanes {
    let hands = random.hands(size);
    let all = hands[0] | hands[1] | hands[2] | hands[3];
    Lanes::new(hands.map(|hand| {
        cards_in(hand).fold(0, |lanes, card| {
            let below = all >> (card / 13 * 13) & ((1 << (card % 13)) - 1);
            lanes | 1 << (card / 13 * 16 + below.count_ones())
        })
    }))
}

#[test]
fn every_card_is_worth_what_plain_search_says() {
    let mut random = Random(0x9E37_79B9_7F4A_7C15);
    for sh in &rules() {
        for trump in STRAINS {
            let mut kept = Search::new(trump, sh);
            let mut tiny = Search::with_limit(trump, sh, 64);
            for round in 0..120 {
                let position = random.position(1 + round % 4, trump, sh);
                let mut plain = Plain::new(sh);
                let expect = plain.cards(&position);
                for guess in [None, Some(0), Some(2), Some(13)] {
                    assert_eq!(kept.card_values(&position, guess), expect, "{position:?} from {guess:?}");
                }
                assert_eq!(tiny.card_values(&position, None), expect, "{position:?} with a tiny table");
                let value = plain.value(&position);
                assert_eq!(kept.value(&position), value, "{position:?}");
                assert_eq!(kept.value_from(&position, 1), value, "{position:?}");
                assert!(kept.reaches(&position, value) && !kept.reaches(&position, value + 1), "{position:?}");
            }
        }
    }
}

#[test]
fn best_cards_are_the_ones_whose_values_add_up_to_the_most() {
    let mut random = Random(0xD1B5_4A32_D192_ED03);
    for sh in &rules() {
        let mut search = Search::preallocated(None, sh, 1 << 12);
        let (mut single, mut tied) = (0, 0);
        for round in 0..400 {
            let trump = STRAINS[round / 8 % 5];
            if round % 8 == 0 {
                search.set_trump(trump);
            }
            let first = random.position(2 + round % 3, trump, sh);
            // The mover can't see two of the other hands: deal them again.
            let seat = first.to_act() as usize;
            let shown = (seat + 1 + random.below(3)) % 4;
            let hidden: Vec<usize> = (0..4).filter(|&s| s != seat && s != shown).collect();
            let mut layouts = vec![first];
            for _ in 0..random.below(12) {
                let mut unseen: Vec<u32> = cards_in(first.hands[hidden[0]] | first.hands[hidden[1]]).collect();
                random.shuffle(&mut unseen);
                let (one, other) = unseen.split_at(first.hands[hidden[0]].count_ones() as usize);
                let mut layout = first;
                layout.hands[hidden[0]] = one.iter().fold(0, |hand, card| hand | 1 << card);
                layout.hands[hidden[1]] = other.iter().fold(0, |hand, card| hand | 1 << card);
                layouts.push(layout);
            }
            let mut totals: HashMap<u32, i32> = HashMap::new();
            for layout in &layouts {
                for (card, tricks) in Plain::new(sh).cards(layout) {
                    *totals.entry(card).or_default() += if seat % 2 == 0 { tricks } else { -tricks };
                }
            }
            // Every other round only some of the cards are asked about.
            let moves: Vec<u32> = cards_in(first.moves()).collect();
            let among = match round % 2 {
                0 => u64::MAX,
                _ => (0..=random.below(moves.len())).fold(0, |mask, _| mask | 1 << moves[random.below(moves.len())]),
            };
            totals.retain(|card, _| among >> card & 1 != 0);
            let most = totals.values().max().unwrap();
            let expect = totals.iter().filter(|t| t.1 == most).fold(0u64, |mask, t| mask | 1 << t.0);
            assert_eq!(search.best_cards(&layouts, among), expect, "round {round}, {among:x}: {layouts:?}");
            *(if expect.count_ones() == 1 { &mut single } else { &mut tied }) += 1;
        }
        assert!(single > 50 && tied > 50, "too few of one kind: {single} single, {tied} tied");
    }
}

/// The claim every shared entry rests on: with the cards below the region
/// dealt out again, each hand as long in each suit as before, the answer is
/// the same.
#[test]
fn an_answer_holds_however_the_cards_below_its_region_lie() {
    let mut random = Random(0xA076_1D64_78BD_642F);
    let mut moved = 0;
    for sh in &rules() {
        for trump in STRAINS {
            let mut search = Search::new(trump, sh);
            for round in 0..150 {
                let left = 2 + round % 3;
                let at = lanes(&mut random, left);
                let leader = random.below(4) as u32;
                for need in 1..=left as i32 {
                    let answer = search.reach(at, leader, need, left as i32);
                    for _ in 0..4 {
                        let mut owners: Vec<(u64, u32)> = Vec::new();
                        for suit in 0..4 {
                            let low: Vec<u64> =
                                cards_in(at.live & !answer & 0x1FFF << (16 * suit)).map(|bit| 1 << bit).collect();
                            let mut seats: Vec<u32> = low.iter().map(|&card| at.owner(card)).collect();
                            random.shuffle(&mut seats);
                            owners.extend(low.into_iter().zip(seats));
                        }
                        let mut hands = at.hands().map(|hand| hand & answer);
                        for (card, seat) in owners {
                            hands[seat as usize] |= card;
                        }
                        let other = Lanes::new(hands);
                        assert_eq!(other.shape, at.shape);
                        moved += (hands != at.hands()) as u32;
                        let value = Plain::new(sh).value(&position_of(&other, leader, trump));
                        assert_eq!(value >= need, answer & YES != 0, "{hands:x?} for {:x?}, {leader} to lead, {trump:?}, {need}", at.hands());
                    }
                }
            }
        }
    }
    assert!(moved > 5_000, "only {moved} deals with a card moved");
}

#[test]
fn the_lengths_alone_never_promise_too_much() {
    let mut random = Random(0x2545_F491_4F6C_DD1D);
    let mut promised = 0;
    for sh in &rules() {
        for trump in STRAINS {
            let rule = Rule::new(trump, sh.is_highest());
            for round in 0..600 {
                let left = 1 + round % 4;
                let at = lanes(&mut random, left);
                let leader = random.below(4) as u32;
                let (ns, ew) = rule.sure(at.shape, leader);
                if ns + ew > 0 {
                    promised += 1;
                    let value = Plain::new(sh).value(&position_of(&at, leader, trump));
                    assert!(ns <= value && value <= left as i32 - ew, "{:x?}: {ns}, {ew}, {value}", at.hands());
                }
            }
        }
    }
    assert!(promised > 500, "only {promised} positions promised anything");
}

/// The trick as the search keeps it against `resolve`, which is checked
/// against `bridge/trick.py`: who is winning after each card, and which cards
/// would win it for the next seat's side.
#[test]
fn tricks_are_won_as_the_rules_say() {
    let mut random = Random(0x8538_ECB5_BD45_6EA3);
    for sh in &rules() {
        for trump in STRAINS {
            let rule = Rule::new(trump, sh.is_highest());
            for _ in 0..500 {
                let at = lanes(&mut random, 4);
                let hands = position_of(&at, 0, trump).hands;
                let leader = random.below(4) as u32;
                let lane = |card: u32| 1u64 << (card / 13 * 16 + card % 13);
                let mut pile = Pile::default();
                let mut plays: Vec<u32> = Vec::new();
                for i in 0..4 {
                    let seat = (leader + i) % 4;
                    let led = plays.first().map(|card| card / 13);
                    let moves: Vec<u32> = cards_in(legal_moves(hands[seat as usize], led)).collect();
                    if i > 0 {
                        let winners = rule.winners(&at, &pile, seat);
                        for &card in &moves {
                            let after = [&plays[..], &[card]].concat();
                            let ours = resolve(&after, leader, trump, sh) % 2 == seat % 2;
                            assert_eq!(winners & lane(card) != 0, ours, "{after:?} led by {leader}, {trump:?}");
                        }
                    }
                    let card = moves[random.below(moves.len())];
                    plays.push(card);
                    pile = rule.play(&pile, seat, lane(card));
                    assert_eq!(at.owner(rule.winner(&pile)), resolve(&plays, leader, trump, sh), "{plays:?}");
                }
                // The next trick's lanes: the same hands less these cards.
                let gone = |seat: u32| plays[((seat + 4 - leader) % 4) as usize];
                let rest = [0, 1, 2, 3].map(|seat| at.hands()[seat as usize] & !lane(gone(seat)));
                let after = at.without(&pile);
                let live = rest[0] | rest[1] | rest[2] | rest[3];
                let closed = rest.map(|hand| {
                    cards_in(hand).fold(0, |lanes, bit| {
                        let below = live & lane_of(1 << bit) & ((1 << bit) - 1);
                        lanes | 1 << (bit / 16 * 16 + below.count_ones())
                    })
                });
                assert_eq!((after.hands(), after.shape), (closed, Lanes::new(closed).shape));
            }
        }
    }
}

/// Doubling moves every entry to where a lookup will find it.
#[test]
fn a_table_keeps_its_entries_when_it_grows() {
    let mut random = Random(0x6C62_272E_07BB_0142);
    let mut table = Table::new(1 << 10, true);
    let mut stored = Vec::new();
    while stored.len() < 300 {
        let left = 2 + random.below(9);
        let at = lanes(&mut random, left.min(6));
        let left = left.min(6) as i32;
        // Any region will do: from some card of each suit up, or none.
        let region = (0..4).fold(0, |region, suit| {
            let lane = 0x1FFF << (16 * suit);
            let floor = 1u64 << (16 * suit + random.below(13));
            region | if at.live & lane == 0 || random.below(4) == 0 { 0 } else { lane & floor.wrapping_neg() }
        });
        let (leader, need) = (random.below(4) as u32, 1 + random.below(left as usize) as i32);
        let answer = region | if random.below(2) == 0 { YES } else { 0 };
        let spot = Spot::new(&at, leader, left);
        if table.get(&at, &spot, need).is_none() {
            assert!(!table.put(&at, &spot, answer, need, left), "a bucket is full: use a larger table");
            stored.push((at, leader, need, left));
        }
    }
    let ask = |table: &mut Table| -> Vec<Option<bool>> {
        let get = |&(at, leader, need, left): &(Lanes, u32, i32, i32)| {
            table.get(&at, &Spot::new(&at, leader, left), need).map(|answer| answer & YES != 0)
        };
        stored.iter().map(get).collect()
    };
    let before = ask(&mut table);
    assert!(before.iter().all(|answer| answer.is_some()));
    for _ in 0..3 {
        let len = table.len();
        table.grow();
        assert_eq!((ask(&mut table), table.len()), (before.clone(), len));
    }
}
