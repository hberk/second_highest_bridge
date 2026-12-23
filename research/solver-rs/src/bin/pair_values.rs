//! A few candidate cards' double dummy values, many positions a run: the
//! look-ahead study's solver (research/draw_lookahead.py). Research only.
//!
//! Input (stdin), one JSON object a line:
//!   {"hands": {"North": "AS KS ...", ...}, "strain": "S", "leader": "West",
//!    "trick": ["2C"], "candidates": ["AS", "3D"], "clip": false}
//! `hands` hold each seat's cards before this trick (the trick's cards too).
//!
//! Output, one line each: {"values": [["AS", 9], ["3D", 8]], "nodes": 123}
//! N/S tricks from the start of this trick. With `clip`, the first candidate
//! is solved exactly and every other one only as one more, the same, or one
//! fewer than it (two zero-window probes), which is all a vote needs.

use serde::Deserialize;
use solver_rs::bitstate::{Position, SecondHighest, NS_SEATS};
use solver_rs::convert::{index_to_text, text_to_index, text_to_mask, trump_to_index};
use solver_rs::search::Search;
use std::io::{self, BufRead, Write};

const SEATS: [&str; 4] = ["North", "East", "South", "West"];

#[derive(Deserialize)]
struct Input {
    hands: std::collections::HashMap<String, String>,
    strain: String,
    leader: String,
    #[serde(default)]
    trick: Vec<String>,
    candidates: Vec<String>,
    #[serde(default)]
    clip: bool,
}

fn run(input: Input) -> Result<String, String> {
    let mut hands = [0u64; 4];
    for (i, seat) in SEATS.iter().enumerate() {
        hands[i] = text_to_mask(input.hands.get(*seat).ok_or("missing hand")?);
    }
    let trump = if input.strain == "NT" { None } else { trump_to_index(&input.strain) };
    let leader = SEATS.iter().position(|s| *s == input.leader).ok_or("bad leader")? as u32;
    let sh = SecondHighest::build();
    let mut engine = Search::new(trump, &sh);
    let mut position = Position::new(hands, leader, trump);
    let mut won = 0i32;
    for token in &input.trick {
        let (after, winner) = position.play(text_to_index(token), &sh);
        if let Some(w) = winner {
            if NS_SEATS.contains(&w) {
                won += 1;
            }
        }
        position = after;
    }
    let mut out = Vec::new();
    let mut first: Option<i32> = None;
    for token in &input.candidates {
        let card = text_to_index(token);
        if position.moves() & (1u64 << card) == 0 {
            return Err(format!("{token} is not legal here"));
        }
        let (after, winner) = position.play(card, &sh);
        let gained = match winner {
            Some(w) if NS_SEATS.contains(&w) => 1,
            _ => 0,
        };
        let value = match first {
            None => {
                let v = gained + engine.value(&after);
                first = Some(v);
                v
            }
            Some(f) if input.clip => {
                // One more than f? the same? else one fewer.
                if engine.reaches(&after, f + 1 - gained) {
                    f + 1
                } else if engine.reaches(&after, f - gained) {
                    f
                } else {
                    f - 1
                }
            }
            Some(f) => gained + engine.value_from(&after, f - gained),
        };
        out.push(format!("[\"{}\",{}]", index_to_text(card), value + won));
    }
    Ok(format!("{{\"values\":[{}],\"nodes\":{}}}", out.join(","), engine.nodes))
}

fn main() {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line.expect("stdin");
        if line.trim().is_empty() {
            continue;
        }
        let text = match serde_json::from_str::<Input>(&line).map_err(|e| e.to_string()).and_then(run) {
            Ok(t) => t,
            Err(e) => format!("{{\"error\":{:?}}}", e),
        };
        let _ = writeln!(stdout, "{text}");
        let _ = stdout.flush();
    }
}
