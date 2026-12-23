//! The robots' real sampled decisions, solved again natively: positions
//! searched (no clock noise) and time, for measuring a change to the search.
//!
//!   node dist/bench.js 200 --record=decisions.txt     # in server/
//!   cargo run --release --bin sampled_bench -- decisions.txt [values|best] [slots]
//!
//! A line of the file is one decision: leader, trump (4: notrump), cards
//! down, those cards, layouts, then each layout's four hands before the trick
//! as 52-bit masks, then the cards to choose from as one more (none: every
//! legal card). One `Search` is kept while the trump stays the same, as in
//! the page (wasm/src/lib.rs `best_cards`). `values` solves every card in
//! every layout and adds up, `best` is `Search::best_cards`; the answers'
//! digest must agree.

use solver_rs::bitstate::{cards_in, Position, SecondHighest, NS_SEATS};
use solver_rs::search::Search;
use std::time::Instant;

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let text = std::fs::read_to_string(&args[1]).expect("the recorded decisions");
    let mode = args.get(2).map_or("best", |s| s.as_str());
    let slots: usize = args.get(3).map_or(65_536, |s| s.parse().expect("table slots"));
    let sh = SecondHighest::build();
    let mut engine: Option<(Option<u32>, Search)> = None;
    let mut digest = 0xcbf2_9ce4_8422_2325u64;
    let mut nodes: Vec<u64> = Vec::new();
    let mut times: Vec<f64> = Vec::new();
    for line in text.lines() {
        let n: Vec<u64> = line.split_whitespace().map(|w| w.parse().expect("a number")).collect();
        let trump = if n[1] == 4 { None } else { Some(n[1] as u32) };
        let down = n[2] as usize;
        let hands = n[4 + down..].chunks_exact(4);
        let among = hands.remainder().first().copied().unwrap_or(u64::MAX);
        let layouts: Vec<Position> = hands
            .map(|h| {
                let mut p = Position::new([h[0], h[1], h[2], h[3]], n[0] as u32, trump);
                for &card in &n[3..3 + down] {
                    p = p.play(card as u32, &sh).0;
                }
                p
            })
            .collect();
        assert_eq!(layouts.len(), n[3 + down] as usize);
        if !matches!(&engine, Some((t, _)) if *t == trump) {
            engine = Some((trump, Search::preallocated(trump, &sh, slots)));
        }
        let search = &mut engine.as_mut().unwrap().1;
        let before = search.nodes;
        let start = Instant::now();
        let best = if mode == "values" {
            let ns = NS_SEATS.contains(&layouts[0].to_act());
            let mut totals = [i32::MIN; 52];
            for c in cards_in(layouts[0].moves() & among) {
                totals[c as usize] = 0;
            }
            for layout in &layouts {
                for (card, tricks) in search.card_values(layout, None) {
                    if among >> card & 1 != 0 {
                        totals[card as usize] += if ns { tricks } else { -tricks };
                    }
                }
            }
            let most = *totals.iter().max().unwrap();
            (0..52).filter(|&c| totals[c] == most).fold(0u64, |m, c| m | 1 << c)
        } else {
            search.best_cards(&layouts, among)
        };
        times.push(start.elapsed().as_secs_f64() * 1000.0);
        nodes.push(search.nodes - before);
        digest = (digest ^ best).wrapping_mul(0x100_0000_01b3);
    }
    let total: u64 = nodes.iter().sum();
    let ms: f64 = times.iter().sum();
    nodes.sort_unstable();
    times.sort_unstable_by(f64::total_cmp);
    let at = |q: f64| ((times.len() - 1) as f64 * q) as usize;
    println!(
        "{mode:>6}: {} decisions, {:.1}M nodes, {:.0} ms, {:.0} ns a node, answers {digest:016x}",
        times.len(), total as f64 / 1e6, ms, ms * 1e6 / total as f64
    );
    for (name, q) in [("median", 0.5), ("p95", 0.95), ("p99", 0.99), ("worst", 1.0)] {
        println!("        {name:<6} {:>9} nodes {:>8.2} ms", nodes[at(q)], times[at(q)]);
    }
}
