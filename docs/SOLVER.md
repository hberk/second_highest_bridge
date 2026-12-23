# Double dummy solver and dataset

Two double dummy solvers, and the dataset built with them for fitting bidding: `bridge/solver/` in Python, the reference every answer is checked against, and `research/solver-rs/` in Rust, the fast one, which the web app runs as WebAssembly.

[CLAUDE.md](../CLAUDE.md) keeps the guardrails and links here. The Rust solver until 2026-12-23, a port of the Python search, and what was measured on it: [archive](archive/2026-12-23-solver.md).

## Commands

```bash
# Double dummy solver
python tests/test_solver_core.py    # packed-int core vs bridge/trick.py, the rules oracle
python tests/test_solver_exact.py   # exhaustive enumeration vs the frozen fixture
python tests/test_solver_search.py  # optimised search vs exhaustive enumeration
python tests/test_solver_api.py     # domain-facing analysis layer + validation
python tests/test_solver_replay.py  # a finished board's decisions, latest trick first
python tests/test_dd_dataset.py      # dataset generator: strains, pairing, resume
python tests/test_solver_rust.py     # Rust engine vs trusted Python search, beyond the fixture
                                     # (SKIP, not pass, when the binary isn't built; CI never builds it)

# Heavier sweeps (all optional, all default to a quick setting)
SOLVER_TEST_SAMPLES=1000000 python tests/test_solver_core.py
SOLVER_EXACT_MAX_CARDS=5 python tests/test_solver_exact.py
SOLVER_RUST_DEEP=1 python tests/test_solver_rust.py

# Rebuild the frozen ground-truth fixtures (only when they must change)
python tests/fixtures/generate_endings.py        # second highest, ~70s
python tests/fixtures/generate_endings_belt.py   # highest card wins, a few minutes

# Build the Rust engine once
cd research/solver-rs && cargo build --release && cargo test --release && cd ../..

# The same engine as WebAssembly for the web app: the robots' search and History
# (research/solver-rs/wasm; see FRONTEND.md, "Double dummy in the History replayer")
cd frontend && npm run wasm

# What a change to the search costs, in positions, which no busy machine
# disturbs: 994 real robot decisions, and a digest of the answers
cd server && node build.mjs bench && node dist/bench.js 200 --record=/tmp/decisions.txt
cd research/solver-rs && cargo run --release --bin sampled_bench /tmp/decisions.txt

# After a rewrite, every stored robot line solved again and compared, and the
# value cache handed over to the new solver (see CHALLENGE.md, "The value cache")
python research/presolve_robot_lines.py --refresh-cache --workers 4

# Double dummy dataset for fitting bidding (resumable, just rerun to continue)
python research/dd_dataset.py --deals 25                            # pure Python
python research/dd_dataset.py --deals 300 --engine rust --workers 6  # ~150x faster per solve

# Bidding training's own deals, every strain for every declarer (resumable;
# Rust engine only; about 15 s of CPU a deal). Writes data/training_deals.json
python research/solve_training_deals.py --deals 400 --workers 4

# Slam deals: filter, screen, finish (resumable; Rust engine only)
python research/slam_deals.py --slams 100 --workers 4

# Fit hand evaluation + bidding policy to that dataset (seconds; prints the report)
python research/hand_value.py
```

## The highest-card rule (Buy it or belt it)

Belt is ordinary bridge, so the same solvers run with one thing changed: which
card of the winning suit takes the trick. Second highest, belted differs from
second highest only in the auction, so it uses the solver as it is.

- **Python**: a `Position` carries its rule (`bitstate.HIGHEST`), and `api` takes `ruleset`.
- **Rust**: the CLI's input takes `"ruleset": "belt"`, which builds the search
  with `SecondHighest::build_highest`. Anything else is second highest.
- **WebAssembly**: `HIGHEST_FLAG` in the trump word (`frontend/src/lib/dd/solver.ts`).
- **Ground truth**: `tests/fixtures/endings_belt.json`, the positions of
  `endings.json` enumerated under the highest-card rule and just as frozen.
  `tests/test_belt.py` holds the Python solver to it, `tests/fixture.rs` the Rust one.
- Belt's and the belted game's solved deals come from `research/solve_belt_deals.py`.

## Solver invariants

Both solvers:

- `bridge/trick.py` is the rules oracle. The solver never redefines the rules; it is property-tested against it.
- A change to `ns_tricks` in `tests/fixtures/endings.json` or `endings_belt.json` means a rules change or a bug — **never** a speedup. Optimisations must reproduce it exactly.
- Seat rotation by two (N↔S, E↔W) leaves a position's value unchanged; rotation by one complements it. Both are asserted in `tests/test_solver_exact.py` and are the sharpest check on seat indexing.
- Two solvers that search differently must still agree on every answer. `tests/test_solver_rust.py` compares them past the fixture's five cards; the web app's tests compare the WebAssembly build with Python's answers.

The Python search (`bridge/solver/search.py`):

- Rank equivalence is only valid when "live" counts unplayed cards **plus** cards face-up on the current trick. Move reduction accounts for the table; the transposition key does not need to, because it is only probed at trick boundaries where the table is empty.
- Enumeration costs ~115x per additional card; the optimised search ~4x. Don't run `brute.py` on more than 5 cards per hand.
- Measured search cost per position: 8 cards ~0.45s median over random endings but ~1.0s for real mid-play positions, 10 cards ~11s, a full 13-card deal ~600s and 3.6M transposition entries (gigabytes). Anything that solves many deals should work from mid-play, not from the opening lead: 100 single-dummy samples from 8 cards each is ~1.7 minutes, from the opening lead it would be ~17 hours.
- `api.card_values` shares one `Search` across all candidate cards. Measured 2.2-2.4x fewer nodes and 2.1-2.4x faster than a fresh table per card, rising slowly with depth. Worth keeping, so don't 'simplify' it into independent solves — but it is a ~2x win, not an order of magnitude.
- Per-card analysis cost is NOT the same as one solve; child positions differ in difficulty from the root. Measured: 8 cards 1.4s, 9 cards 4.1s, 10 cards 38s. Interactive per-card analysis is viable for roughly the last six tricks of a hand, not the whole hand.
- Move ordering is sound by construction (it reorders, never filters), so it is judged purely on nodes and wall time. Two ordering ideas were measured and rejected — ranking leads by distance from the second-highest outstanding card, and killer moves. Don't re-add them without new evidence; see the docstring in `search.py`.

## The Rust engine

Since 2026-12-23 it is a search of its own, not a port of `search.py`. `src/search.rs` opens with why its shortcuts are sound; read that before changing them. In short:

- **One entry for many deals** (partition search, Ginsberg 1996; `lanes.rs`, `table.rs`). Few cards ever matter by their rank, so every answer names the region of cards it rests on, and a table entry holds only who has those. It serves every deal of the cards below them, which is what the 16 layouts of a robot's decision are.
- **A learned card order** (`order.rs`): two weights a card, nudged whenever the first card tried fails and a later one works. It only orders, so it can't change an answer.
- **Sure tricks from the lengths alone** (`Rule::sure`), and a last trick that plays itself.
- **A robot's decision** (`best_cards`, `sampled.rs`): the cards that tie for the most tricks over the layouts, a race that never finishes the cards that fall behind.
- **The table is capped** at 2^25 slots of 32 bytes, 1 GB (`MAX_TABLE_ENTRIES`; the History replayer's at 67 MB, the robots' at 2 MB). A lost entry costs time, never an answer: the fixture is re-checked with tables of a few slots. Uncapped, one deal of the old solver took 8.9 GB and two at once swapped a 16 GB machine to a standstill.

| | old | new |
|---|---|---|
| 994 robot decisions (up to 16 layouts, 2 to 8 cards a hand), in WebAssembly | 26.1 s | 2.3 s |
| ...positions, both leaving out the cards that fall behind | 164M | 24.9M |
| 1,425 stored robot lines, every card of all 52 plays, positions | 340 billion | 38 billion |
| ...entries in the table, the hardest line | 66.9M | 12.6M |
| History in the browser, 11 boards, tricks 1 and 2: median / worst | 19.5 s / 149 s | 1.6 s / 8.5 s |

**What holds it to the rules**: the frozen fixtures, both rules; every value of the 1,703 robot lines the old solver had stored, solved again and compared (360,724 card values, none different, 62 minutes on 4 cores); Belt's 800 stored deals, every strain and declarer (16,000 counts, none different, 26x faster: 7.3 CPU hours to 17 minutes); and `src/tests.rs`, which compares every card's value, and the robots' choice over layouts, with a plain exhaustive solver on thousands of small deals, half of them in two suits only so entries are shared all the time, and checks that an answer really holds however the cards below its region lie. Seven bugs planted one at a time in the shortcuts were all caught.

**Measured and rejected** on the 994 decisions, so don't re-add without new evidence:

- Buckets of 16 or 32 entries (10 to 12% fewer positions, no time saved); the top two, four or five cards of a suit in the index instead of three; reading a bucket's entries in one go.
- Not fixing ranks when one side holds every card of the winning suit; leaving suits only one hand holds out of the region; sharing a success, not only a failure, between low cards.
- Renaming suits to share more entries, killer moves, a table lookup before the fourth hand plays, rotating the seat on lead.
- Counting each suit's own certain tricks and adding them up is **unsound** here: it was wrong 0.1% of the time with two tricks left. A bound from ranks that is sound would save an estimated 15 to 20% of positions for about 150 subtle lines; not built.
- On the solver before it: solving one card per touching run and copying its value to the others, which the shared table already gives; and a cutoff for suits only the leader holds, which on its own saved 1 to 2% (it is part of the sure tricks now).

## Dataset invariants

- The dataset stores **raw hands and trick counts, never features**, so it outlives any feature design. Strain and declarer choice use only suit lengths and HCP, never `ai.py`, so the data does not depend on the evaluation it exists to replace.
- Slow deals are **never skipped or timed out**: that would bias the data towards easy deals.
- Both declaring sides of a strain share one `Search`, and the second solve starts from the first's answer via `Search.value_from`. Measured 1.45x cheaper than two separate solves, with identical results. `value_from` alone is 1.3-1.4x cheaper than `value` with an exact guess, ~1.1x when off by two.
- Workers are sized from free RAM at ~1.2 GB each (one full-deal table measured ~0.54 GB of Python allocations) and replaced after every task, because Python does not reliably return a large table's memory to the OS. On this 16 GB machine that allows about 3-8 workers, not 12. The Rust engine keeps the same estimate: its table is capped at 1 GB, 1.5 GB for the moment it doubles for the last time.
- Records are appended and fsynced one at a time; rerunning skips finished (deal, strain) pairs and repairs a line cut off by a hard kill. This applies identically to both engines — `solve_strain_rust` returns the same record shape as `solve_strain` (an added `'engine'` field says which one produced a row), so a `.jsonl` file can mix engines across runs without special-casing.
- `--engine rust` fails fast with a clear message (naming the exact `cargo build --release` command) if the binary is missing, both at the CLI (`main()`) and inside `solve_strain_rust` itself — never silently falls back to Python, which would make a dataset's provenance ambiguous.
- **Slam deals are filtered, not built** (`research/slam_deals.py`, 2026-10-22). Dealing costs 29 µs and a solve 10-400 s, so rejecting random deals is free, and the deals kept are exactly as random as any deal passing the filter; building hands (planting a void) would change the sample. Measured on the 400 pilot deals (26 slam hands of 800 sides) and 200 fresh ones: a 9+ card fit keeps 39% of sides and catches 23/26 slams, 7.2% / 6.5% of kept sides make slam; requiring a void or a 10+ fit too doubles the rate (13.6% / 13.3%) but catches only 19/26, all with a void or long fit, which would teach the bidding that slam needs a void. HCP barely predicts slam here. The side's two best fits held its best result on all 26 slam hands (notrump never beat them), and solving them with that side declaring is ~28% of a full deal. The opponents are not skippable on a slam deal: they still take 5-11 tricks (median 8) in their best fit, and a doubled sacrifice beats the slam on 13-20 of the 26 hands by vulnerability, so hits are solved in full. CPU seconds per slam deal found: random deals solved in full ~2,100; filter, screen, finish ~600.
