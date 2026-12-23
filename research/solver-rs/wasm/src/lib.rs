//! The solver for the browser: one played board, analysed decision by
//! decision, with one `Search` kept through the board.
//!
//! wasm32-unknown-unknown has no OS, so everything goes through two buffers
//! of u32 in this module's memory. JS writes a board into the input buffer,
//! calls `load`, then `analyse(i)` for the decisions it wants, latest first:
//! the endgame is cheap and fills the table the earlier tricks reuse.
//!
//! Input words: [leader seat, trump (0-3 = C D H S, 4 = notrump; plus
//! HIGHEST_FLAG for BELT, where the highest card wins), table slots,
//! play count, then each seat's hand as two words (low 32 bits, high 20),
//! North East South West, then the plays as card numbers (13 * suit + rank,
//! rank 0 = the 2), in play order]. Seats are 0-3 = North East South West.
//!
//! `analyse` writes [card, tricks]* to the output buffer: each legal card's
//! N/S tricks for the REST of the hand after it, both sides perfect, the
//! same number `bridge/solver/api.card_values` gives. JS adds the tricks
//! already won.
//!
//! `value(leader, guess)` solves the loaded deal from its first trick with
//! `leader` on lead instead: N/S's tricks for the whole hand. One load per
//! strain serves all four declarers, sharing the table (the deal's tricks
//! and par in History). `guess` (0-13) only orders the probes.

use solver_rs::bitstate::{Position, SecondHighest};
use solver_rs::search::Search;
use std::cell::RefCell;

/// Set in the trump word to solve under BELT's rule (the highest card wins).
const HIGHEST_FLAG: u32 = 0x100;

struct Board {
    engine: Search,
    /// The position before each play.
    positions: Vec<Position>,
    /// The deal before any play, for `value`.
    hands: [u64; 4],
    trump: Option<u32>,
}

/// The sampled search's own solver, kept from one decision to the next. A
/// table entry bounds the tricks from a position, whatever deal it came from,
/// so keeping it changes no answer, only the time. Another trump suit empties
/// the table and keeps the learned card order.
struct Sampler {
    engine: Search,
    trump: Option<u32>,
    highest: bool,
    limit: usize,
}

thread_local! {
    static SAMPLER: RefCell<Option<Sampler>> = const { RefCell::new(None) };
    static SH: &'static SecondHighest = Box::leak(Box::new(SecondHighest::build()));
    /// BELT's rule, the highest card wins: asked for by HIGHEST_FLAG.
    static HIGH: &'static SecondHighest = Box::leak(Box::new(SecondHighest::build_highest()));
    static BOARD: RefCell<Option<Board>> = const { RefCell::new(None) };
    static INPUT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static OUTPUT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
}

/// Room for `words` u32 of input; returns where to write them.
#[unsafe(no_mangle)]
pub extern "C" fn input(words: usize) -> *mut u32 {
    INPUT.with(|b| {
        let mut b = b.borrow_mut();
        b.clear();
        b.resize(words, 0);
        b.as_mut_ptr()
    })
}

/// Where `analyse` left its answer.
#[unsafe(no_mangle)]
pub extern "C" fn output() -> *const u32 {
    OUTPUT.with(|b| b.borrow().as_ptr())
}

/// Read the board in the input buffer. 0 when it loaded; otherwise
/// -1 malformed input, -2 hands that overlap or differ in size,
/// -(100 + i) when play i isn't legal for the seat to act.
#[unsafe(no_mangle)]
pub extern "C" fn load() -> i32 {
    let words = INPUT.with(|b| b.borrow().clone());
    BOARD.with(|b| *b.borrow_mut() = None);
    if words.len() < 12 {
        return -1;
    }
    let (leader, rule_word, limit, count) = (words[0], words[1], words[2], words[3] as usize);
    let highest = rule_word & HIGHEST_FLAG != 0;
    let trump_word = rule_word & !HIGHEST_FLAG;
    if leader > 3 || trump_word > 4 || words.len() != 12 + count || count > 52 {
        return -1;
    }
    let trump = if trump_word == 4 { None } else { Some(trump_word) };
    let mut hands = [0u64; 4];
    let mut seen = 0u64;
    for (seat, hand) in hands.iter_mut().enumerate() {
        *hand = words[4 + 2 * seat] as u64 | (words[5 + 2 * seat] as u64) << 32;
        if *hand >> 52 != 0 || *hand & seen != 0 {
            return -2;
        }
        seen |= *hand;
    }
    let size = hands[0].count_ones();
    if hands.iter().any(|h| h.count_ones() != size) || count > 4 * size as usize {
        return -2;
    }
    let sh = if highest { HIGH.with(|s| *s) } else { SH.with(|s| *s) };
    let mut position = Position::new(hands, leader, trump);
    let mut positions = Vec::with_capacity(count);
    for (i, &card) in words[12..].iter().enumerate() {
        if card >= 52 || position.moves() & (1u64 << card) == 0 {
            return -(100 + i as i32);
        }
        positions.push(position.clone());
        position = position.play(card, sh).0;
    }
    // The position after the last play, so `analyse(count)` answers the next
    // decision: the replayer's "try another line" asks it card by card.
    if position.moves() != 0 {
        positions.push(position);
    }
    BOARD.with(|b| {
        *b.borrow_mut() = Some(Board {
            engine: Search::preallocated(trump, sh, limit.max(1) as usize),
            positions,
            hands,
            trump,
        })
    });
    0
}

/// Score every legal card before play `i`; returns how many, or -1 when no
/// board is loaded or `i` is past its plays.
#[unsafe(no_mangle)]
pub extern "C" fn analyse(i: usize) -> i32 {
    BOARD.with(|b| {
        let mut b = b.borrow_mut();
        let Some(board) = b.as_mut() else { return -1 };
        let Some(position) = board.positions.get(i).cloned() else { return -1 };
        let values = board.engine.card_values(&position, None);
        OUTPUT.with(|o| {
            let mut o = o.borrow_mut();
            o.clear();
            for (card, tricks) in &values {
                o.push(*card);
                o.push(*tricks as u32);
            }
        });
        values.len() as i32
    })
}

/// N/S's tricks for the whole loaded deal with `leader` (0-3) on lead to
/// the first trick, both sides perfect; -1 when no board is loaded or the
/// leader isn't a seat.
#[unsafe(no_mangle)]
pub extern "C" fn value(leader: u32, guess: i32) -> i32 {
    BOARD.with(|b| {
        let mut b = b.borrow_mut();
        let Some(board) = b.as_mut() else { return -1 };
        if leader > 3 {
            return -1;
        }
        let position = Position::new(board.hands, leader, board.trump);
        board.engine.value_from(&position, guess)
    })
}

/// Entries in the loaded board's table, for measuring memory.
#[unsafe(no_mangle)]
pub extern "C" fn table_entries() -> usize {
    BOARD.with(|b| b.borrow().as_ref().map_or(0, |board| board.engine.table_len()))
}

/// Drop the board and its table.
#[unsafe(no_mangle)]
pub extern "C" fn unload() {
    BOARD.with(|b| *b.borrow_mut() = None);
}

/// The robots' sampled search: of the cards asked about, those that tie for
/// the most tricks for the side to act, summed over several layouts of the
/// unseen cards.
///
/// Input words: [leader seat, trump word as in `load`, table slots, cards in
/// the trick so far, layout count, the cards asked about as a hand's two
/// words, then the trick's cards in play order, then each layout's hands as
/// in `load`, before the trick]. Output: the best cards. Returns how many (0:
/// none asked about is legal), -1 for malformed input, -2 for hands that
/// overlap or differ in size, -(100 + i) when trick card i isn't legal.
#[unsafe(no_mangle)]
pub extern "C" fn best_cards() -> i32 {
    let words = INPUT.with(|b| b.borrow().clone());
    if words.len() < 7 {
        return -1;
    }
    let (leader, rule_word, limit) = (words[0], words[1], words[2].max(1) as usize);
    let (down, count) = (words[3] as usize, words[4] as usize);
    let among = words[5] as u64 | (words[6] as u64) << 32;
    let highest = rule_word & HIGHEST_FLAG != 0;
    let trump_word = rule_word & !HIGHEST_FLAG;
    if leader > 3 || trump_word > 4 || down > 3 || !(1..=1024).contains(&count) || words.len() != 7 + down + 8 * count {
        return -1;
    }
    let trump = if trump_word == 4 { None } else { Some(trump_word) };
    let sh = if highest { HIGH.with(|s| *s) } else { SH.with(|s| *s) };
    let mut layouts = Vec::with_capacity(count);
    for layout in words[7 + down..].chunks_exact(8) {
        let mut hands = [0u64; 4];
        let mut seen = 0u64;
        for (seat, hand) in hands.iter_mut().enumerate() {
            *hand = layout[2 * seat] as u64 | (layout[2 * seat + 1] as u64) << 32;
            if *hand >> 52 != 0 || *hand & seen != 0 {
                return -2;
            }
            seen |= *hand;
        }
        let size = hands[0].count_ones();
        if size == 0 || hands.iter().any(|h| h.count_ones() != size) {
            return -2;
        }
        let mut position = Position::new(hands, leader, trump);
        for (i, &card) in words[7..7 + down].iter().enumerate() {
            if card >= 52 || position.moves() & (1u64 << card) == 0 {
                return -(100 + i as i32);
            }
            position = position.play(card, sh).0;
        }
        layouts.push(position);
    }
    let best = SAMPLER.with(|b| {
        let mut b = b.borrow_mut();
        if !matches!(&*b, Some(s) if s.highest == highest && s.limit == limit) {
            *b = None; // Its memory first.
        }
        let s = b.get_or_insert_with(|| Sampler {
            engine: Search::preallocated(trump, sh, limit),
            trump,
            highest,
            limit,
        });
        if s.trump != trump {
            s.engine.set_trump(trump);
            s.trump = trump;
        }
        s.engine.best_cards(&layouts, among)
    });
    OUTPUT.with(|o| {
        let mut o = o.borrow_mut();
        o.clear();
        o.extend((0..52u32).filter(|c| best >> c & 1 != 0));
        o.len() as i32
    })
}
