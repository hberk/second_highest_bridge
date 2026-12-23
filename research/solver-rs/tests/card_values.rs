//! `card_values` copies a card's value to the touching cards above it (the
//! search's rank equivalence) instead of solving each: every copied value
//! must be what solving that card gives, mid-trick too, under both rules.
use solver_rs::bitstate::{cards_in, Position, SecondHighest, NS_SEATS};
use solver_rs::search::Search;

fn xorshift(state: &mut u64) -> u64 {
    *state ^= *state << 13;
    *state ^= *state >> 7;
    *state ^= *state << 17;
    *state
}

/// A random deal of `size` cards a hand, and up to three cards of the first
/// trick played at random.
fn random_position(state: &mut u64, size: usize, sh: &SecondHighest) -> Position {
    let mut deck: Vec<u32> = (0..52).collect();
    for i in (1..52).rev() {
        let j = (xorshift(state) % (i as u64 + 1)) as usize;
        deck.swap(i, j);
    }
    let mut hands = [0u64; 4];
    for (k, card) in deck.iter().take(4 * size).enumerate() {
        hands[k % 4] |= 1u64 << card;
    }
    let trump = match xorshift(state) % 5 {
        4 => None,
        t => Some(t as u32),
    };
    let mut position = Position::new(hands, (xorshift(state) % 4) as u32, trump);
    for _ in 0..xorshift(state) % 4 {
        let moves: Vec<u32> = cards_in(position.moves()).collect();
        let card = moves[(xorshift(state) % moves.len() as u64) as usize];
        position = position.play(card, sh).0;
    }
    position
}

fn check(sh: &SecondHighest, seed: u64) {
    let mut state = seed;
    for _ in 0..300 {
        let size = 2 + (xorshift(&mut state) % 5) as usize;
        let position = random_position(&mut state, size, sh);
        let mut engine = Search::new(position.trump, sh);
        let values = engine.card_values(&position, None);
        let mut alone = Search::new(position.trump, sh);
        for (card, tricks) in values {
            let (after, winner) = position.play(card, sh);
            let gained = matches!(winner, Some(w) if NS_SEATS.contains(&w)) as i32;
            assert_eq!(tricks, gained + alone.value(&after), "card {card} of {position:?}");
        }
    }
}

#[test]
fn copied_values_match_solving_each_card() {
    check(&SecondHighest::build(), 0x9E37_79B9_7F4A_7C15);
}

#[test]
fn copied_values_match_under_the_highest_card_rule() {
    check(&SecondHighest::build_highest(), 0x2545_F491_4F6C_DD1D);
}
