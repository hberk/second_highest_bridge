# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

It holds what every session needs. The detail lives in `docs/`, one topic per file. **Read the
doc for the area you're changing before you change it**; the guardrails below say why.

## Commands

```bash
# The game is the web app in frontend/ (commands below). The Python code is
# its reference engine, with no UI and no third-party dependencies.

# Run every test and report all failures (doesn't stop at the first one)
python tests/run_all.py
python tests/run_all.py test_gib          # only these files (--skip NAME: all but these; CI's three jobs)

# Individual suites
python tests/test_rules.py      # second-highest trick rule + follow-suit
python tests/test_scoring.py    # duplicate scoring: minors, slams, doubled/redoubled
python tests/test_bidding.py    # auction rules/errors, scoring basics, 40 seeded AI games
python tests/test_sim.py        # smoke test: one seeded AI vs AI game with invariants
python tests/test_bidding_calibration.py  # interim threshold calibration guards
python tests/test_bidding_rebids.py       # agreed-suit rebids, minor-suit game
python tests/test_gib.py                  # GIB 2/1 conventions, call by call
python tests/test_lin.py                  # LIN hand records: round trips, BBO variants, refusals
python tests/test_challenge.py            # challenge grading: par = bidding + play loss
python tests/test_card_play_rules.py      # the card-play rules from deals 92, 156, 174
python tests/test_slam_deals.py           # slam deal generator: filter, screen, finish, resume
python tests/test_table_count.py          # the table count: rules read it, it's true of the deal
python tests/test_presolve_cache.py       # robot-line presolve: value cache, solver carry-over, resume, --set, the rule check
python tests/test_suit_combos.py          # suit combination solver: exact best lines, October's solved list
python tests/test_stood_pass.py           # a pass over partner's call stands (ai.STOOD_PASS)
python tests/test_opp_aware.py            # the opponents' calls read with ours (gib.INTERFERENCE_READ and friends)
python tests/test_play_information.py     # what robots may know in play: no peek before the lead, show-outs, auction lengths
python tests/test_belt.py                 # Buy it or belt it: highest-card tricks, the forced double, Belt par, the solver's rule
python tests/test_belt_robots.py          # the Belt robots (belt.py): forced double, habits, whole boards
python tests/test_belt_challenge.py       # Belt's own Challenge and training deals, the Belt robot table
python tests/test_belted.py               # Second highest, belted: its rules, JP bidding, Challenge
python tests/test_belt_bidding.py         # Belt's own bidding system: legal calls, true alerts, read as meant
python tests/test_tenace_lead.py          # no lead into dummy's tenace; cover so partner can see
python tests/test_belt_play_check.py      # Belt's card play report: switches, pairing, the committed baseline
python tests/test_defence_sampled_play.py # SAMPLED_DEFENCE_PLAY and GAP_PARTNER_CARDS on deals 186 and 92
python tests/test_play_fingerprint.py     # the replay's fingerprint: which recorded deals a robot change keeps
python tests/test_determinism.py          # robots use no RNG or clock (K2); its twin is engine/determinism.test.ts
```

The solver suites (`test_solver_*.py`, `test_dd_dataset.py`) are listed in
[docs/SOLVER.md](docs/SOLVER.md#commands).

`run_all.py` reports a test that raises `unittest.SkipTest` as SKIP (the Rust
solver tests, when the binary isn't built), never as a pass. It runs module-level
`test_*` functions and `unittest.TestCase` methods alike.

Solver, dataset and Rust engine commands: [docs/SOLVER.md](docs/SOLVER.md#commands).

```bash
cd frontend
npm install
rustup target add wasm32-unknown-unknown   # once: the History replayer's solver
npm run wasm       # build it (dev, test and build run this first, and fail without Rust)
npm run fixtures   # export the Python engine's behaviour (needs Python 3.12+)
npm test           # TS engine parity with Python + headless table flow + WASM solver
npm run check      # svelte-check
npm run dev        # local dev server; tables proxied to a local server/ (npm run dev there)
npm run build      # the site in frontend/dist (server/cf's `npm run site` builds the deployed one)
```

On the owner's Windows machine Rust is the **GNU** toolchain (`stable-x86_64-pc-windows-gnu`,
installed 2026-10-27), so no Visual Studio Build Tools are needed; `cargo` is in
`~/.cargo/bin`, which a shell opened before the install may not have on its PATH.

```bash
cd server          # the table server for Node 24, now only for local dev and tests: docs/MULTIPLAYER_PLAN.md
npm install
npm test           # real sockets on a random port, a temp SQLite file
npm run check      # tsc
npm run dev        # build and run on :8787 (BRIDGE_DEV=1 ALLOWED_ORIGINS=http://localhost:5173)
npm run bench      # robot decision times and retained memory, 200 boards, same-cards hash
npm run bench:phone  # the same boards in Chromium at 4x CPU slowdown (needs Playwright)
npm run card-play -- 2000 now: --base=SAMPLED_SEARCH_CARDS=8   # card play head to head on fresh deals: docs/CHALLENGE.md
```

```bash
cd server/cf       # the same tables on Cloudflare (Worker + Durable Objects): MULTIPLAYER_PLAN M7
npm install
npm test           # the Worker in workerd on a random port (needs `npm run wasm` in frontend/ first: the table object imports solver.wasm)
npm run check      # tsc
npm run site       # the site for Cloudflare (visit count and shared boards on), into frontend/dist
npm run boards     # the shared boards report from D1 (needs CLOUDFLARE_D1_TOKEN): docs/SHARED_BOARDS.md
npm run visitors   # visit counts from Analytics Engine (needs CLOUDFLARE_ANALYTICS_TOKEN)
npm run dev        # wrangler dev on :8787 (needs `npm run site` first)
npm run site:beta  # the same site for the beta copy (bridge-beta), which every PR deploys
```

main deploys it to https://bridge.second-highest.workers.dev (the `cloudflare` job in
`pages.yml`, with the `cloudflare` environment's secrets). It is the game's only site:
GitHub Pages and the homelab were retired on 2026-11-22. Every PR into main also goes to
the beta copy, https://bridge-beta.second-highest.workers.dev, with its own data (the
`beta` job; [MULTIPLAYER_PLAN](docs/MULTIPLAYER_PLAN.md#the-beta-copy)).

Workflows (`.github/workflows/`): `pages.yml` tests every PR and deploys main;
`boards.yml` writes the daily public report (`STATS.md` on the `stats` branch);
`visitors.yml` prints the visit counts. `pages.yml` runs the Python suite as three
parallel jobs (about 20 minutes) and caches the fixtures when no Python-side file
changed (about 12 minutes warm, 40 cold); a change under
`research/data/` or to the engine makes the next run cold.

## Environment

Python 3.9 or newer, standard library only. Developed on 3.9.13, and the full suite
(236 tests as of 2026-10-22; 540 on 2026-12-08) passes unchanged on **3.12.10** — no source edits were
needed, because every file already starts with `from __future__ import annotations`.
`.python-version` pins 3.12, the reference (below) and what CI and the fixtures use.
A 3.12 virtualenv lives in `.venv/` (gitignored); `./.venv/Scripts/python.exe`
runs it on Windows.

The owner develops on Windows; use `$env:PYTHONIOENCODING='utf-8'` in PowerShell if
running CLI commands that print suit symbols.

Cloud sessions run in a Linux container with `python3.12`. Add the wasm target
(`rustup target add wasm32-unknown-unknown`) before the first `npm test`, and
`cargo build --release` in `research/solver-rs` before any presolve or
`--engine rust` run. Run long measurements in the background in chunks of at
most two hours: the container can be reclaimed.

**Python 3.9 and 3.12 do not evaluate hands identically.** From 3.12, `sum()`
over floats is compensated (Neumaier), so `eval_hand_sh` can differ in the last
bit: one hand sums to 0.22100000000000006 on 3.9 and 0.22100000000000009 on
3.12. No decision in 1,200 test games moved, but a hand landing exactly on a
threshold could bid differently on the two. 3.12 is the reference.

## Game Rules

This is a Contract Bridge variant where **the second-highest card in the winning suit wins each trick** (not the highest). The winning suit is trump if any trump was played, otherwise the led suit (including in No-Trump contracts). If only one card of the winning suit is played it wins outright.

Full Bridge Bidding (Auction) from 1♣ to 7NT with Pass, Double (X), and Redouble (XX), Dealer and Vulnerability rotations, and complete duplicate Bridge scoring. Solo: the human plays South; North, East, and West bid via AI. If N/S wins the contract, dummy is revealed and played by the human declarer. Multiplayer (the beta at bridge.second-highest.workers.dev): two to four people in any seats, robots in the rest; every view turns so you sit at the bottom.

Three games share the app, each a ruleset in `bridge/rulesets.py` (`engine/rulesets.ts`). A board
stored without one is second highest. Ask the rule (`highest_wins`, `forced_double`), not the game's name.

| game | ruleset | trick | auction | robots |
|---|---|---|---|---|
| Second highest | `second_highest` | second-highest card | ordinary | `gib.py`, `ai.py` |
| Buy it or belt it | `belt` | highest card | the pass-out seat may not pass an undoubled bid, so every contract ends doubled | `belt_bidding.py`, `belt.py` |
| Second highest, belted | `second_highest_belt` | second-highest card | as Belt | `belt_bidding.py` counting JP, `ai.py`'s cards |

## Where things are

| path | what | detail |
|---|---|---|
| `card.py` | `Card`, `deal()`, suits/strains/ranks, bid parsing | [ARCHITECTURE](docs/ARCHITECTURE.md) |
| `bridge/` | auction, trick (the rules oracle), scoring, LIN, suit combinations (`suit_combos.py`) | [ARCHITECTURE](docs/ARCHITECTURE.md) |
| `bridge/solver/` | double dummy solver | [SOLVER](docs/SOLVER.md) |
| `gib.py`, `ai.py` | robot bidding (GIB first, the previous system as fallback), hand evaluation, card play | [BIDDING](docs/BIDDING.md), [CHALLENGE](docs/CHALLENGE.md) |
| `belt.py`, `belt_bidding.py` | the Belt robots: the forced double and card play; Belt's own bidding system | [BELT_BIDDING](docs/BELT_BIDDING.md), [CHALLENGE](docs/CHALLENGE.md) |
| `challenge.py`, `data/solved_deals.json` | head-to-head mode on 400 solved deals | [CHALLENGE](docs/CHALLENGE.md) |
| `data/belt_*.json`, `data/belted_*.json` | the other two games' solved deals, and Belt's suit puzzles | [CHALLENGE](docs/CHALLENGE.md), [FRONTEND](docs/FRONTEND.md) |
| `frontend/src/lib/table/` | multiplayer: the table core, the protocol, the browser's `RemoteTable` | [MULTIPLAYER_PLAN](docs/MULTIPLAYER_PLAN.md) |
| `server/` | the table code Cloudflare shares (`tables.ts`, `store.ts`), plus a Node server (SQLite, WebSockets) for local dev and tests; not deployed | [MULTIPLAYER_PLAN](docs/MULTIPLAYER_PLAN.md) |
| `server/cf/` | the same tables on Cloudflare: a Worker, a Durable Object per table | [MULTIPLAYER_PLAN](docs/MULTIPLAYER_PLAN.md#m7-built-2026-11-18) |
| `data/training_deals.json` | Bidding training's own solved deals, never the challenge's | [FRONTEND](docs/FRONTEND.md) |
| `frontend/` | the game: the phone-first web app (Svelte), a static site | [FRONTEND](docs/FRONTEND.md) |
| `research/` | dataset, fitting, the Rust solver; never imported by the Python app. The web app's History replayer runs `research/solver-rs/wasm` as WebAssembly | [SOLVER](docs/SOLVER.md), [BIDDING](docs/BIDDING.md), [FRONTEND](docs/FRONTEND.md) |
| `tests/` | the Python suites; `tests/fixtures/endings.json` (Belt's: `endings_belt.json`) is frozen solver ground truth | |

## Key Invariants

- `Card.__eq__` and `__hash__` are both defined (hashable, usable in sets/dicts).
- All files start with `from __future__ import annotations` for Python 3.9 union type compatibility.
- `deal()` returns hands already sorted high-to-low within each suit — don't re-sort in display code.
- The `played` list passed to `ai_play` is cumulative across the full game; it grows after each completed trick in the game loop (`Game` in the web app, `main.py`, the tests).

## Guardrails

Each of these was measured or learned the hard way. The linked doc has the evidence; read
it before going against one.

**Rules and the solver** ([SOLVER](docs/SOLVER.md))
- `bridge/trick.py` is the rules oracle; the solver never redefines the rules.
- A change to `ns_tricks` in `tests/fixtures/endings.json` or `endings_belt.json` means a rules change or a bug,
  **never** a speedup. A solver port (the Rust one) is checked against it before it's trusted.
- Only `bridge/solver/convert.py` translates between domain objects and solver ints.
- Don't run `brute.py` on more than 5 cards per hand.
- The dataset never skips or times out slow deals, and `--engine rust` never silently falls
  back to Python.

**Bidding** ([BIDDING](docs/BIDDING.md), [BIDDING_PREVIOUS](docs/BIDDING_PREVIOUS.md), [BIDDING_RESEARCH](docs/BIDDING_RESEARCH.md))
- GIB was adopted by choice and measures worse than the previous system. **Do not "fix" GIB
  toward the measured system.** The previous system stays behind `ai.USE_GIB = False`.
- Never quote a declaring-side figure for a competitive decision; use the head-to-head metric.
- Most constant-tuning is below the noise floor. Don't tune against an unpaired mean.
- `LENGTH_BONUS` and `GAME_TRICKS` are on the same scale and move together.
- The hand evaluator is at the information ceiling of card counting, and the notrump
  evaluation isn't worth improving. Don't reopen either without a new idea.

**Alerts and escaping** ([ARCHITECTURE](docs/ARCHITECTURE.md))
- An alert states what the call *shows*: every number it quotes must be true of the hand, it
  depends only on the auction and the call, it stays under 70 characters, and pass reasons are
  hidden while the board is live. The first two are machine-checked. The web app's bidding box
  explains every call by reading the robots' alerts, so it relies on the second.
- No `{@html}` in Svelte (a test bans it), so every string the app shows is escaped. The app
  takes text in four places: the self-alert box, LIN import, a table name and the problem report
  (stored, never shown). A new one needs the same care.

**Determinism** ([CHALLENGE](docs/CHALLENGE.md))
- `ai.py` imports no RNG, so the robot table and the benchmark cannot drift. `hands_for`
  rebuilds deals from stored text and must never reseed the global RNG.

**Multiplayer** ([MULTIPLAYER_PLAN](docs/MULTIPLAYER_PLAN.md))
- A seat receives only what `viewFor` builds (`table/core.ts`); `core.test.ts` scans every view at
  every step for another hand's cards and partner's live alerts. A new field in a view goes through it.
- The robots at a table are the solo robots, call for call (the parity test). The server imports the
  engine as is, never `engine/challenge.ts` (`build.mjs` fails if it would).

**The Svelte port** ([FRONTEND](docs/FRONTEND.md))
- `frontend/src/lib/engine/` is a line-for-line port held to the Python by fixtures, with exact
  equality, floats included. **Change `ai.py` or `gib.py` and the port fails until it follows.**
- The History replayer's double dummy solver is `research/solver-rs` as WebAssembly, checked
  against the Python solver (`dd.test.ts`). It has no fallback, and its table is capped for
  phones (`TABLE_LIMIT`, 2M slots, 69 MB); a smaller cap costs time, never a value.

## How changes ship

The owner's standing rules for working here. They apply to every session.

- **Measure, then ask.** A robot change goes behind a switch in `ai.py` or
  `gib.py` and is measured head to head: `research/gib_h2h.py` or
  `research/gib_fresh_h2h.py` for bidding, `research/card_play_h2h.py` for
  play. 2,000 fresh deals a seed is enough (1,000 for a combined check); no
  10,000-deal runs unless asked. The owner sees the result before the switch
  goes on, and it gets a [ROBOT_PROGRESS](docs/ROBOT_PROGRESS.md) row kept or
  not.
- **A card play rule is also checked for tricks given away, in its own
  thread, before the owner is asked**:
  `python research/rule_play_check.py SWITCH` (200 deals, about an hour plus
  the solving of the lines it changes). Show its table (tricks given a board
  per side, off and on) and its first-changed-card count (better / worse) with
  the head-to-head. A head to head can hide a rule that gives tricks away on
  both sides: COVER_PARTNER_SIGHT did, and it was only caught in the combined PR.
- **UI changes are approved from phone-sized mockups** (screenshots) before
  any code. Keep UI text short.
- **One combined PR per batch.** A finished, approved change is pushed on its
  own branch and never gets its own PR. One combined branch merges the
  batch, reruns every suite, bumps the version in `frontend/`, `server/` and
  `server/cf/` `package.json`, adds the [CHANGELOG](CHANGELOG.md) entry
  (dated the day it merges) and opens a single PR, only once every test
  passes. Each combined PR then gets an independent review.
- **Every combined PR reports card play as tricks given away per side**:
  `python research/presolve_robot_lines.py --deals 200 --workers 4 --out <after>.jsonl`,
  then `python research/robot_line_report.py --in <after>.jsonl --compare research/data/robot_lines.jsonl`.
  The table goes in the PR body and a "Card play, mistakes added up" row in
  ROBOT_PROGRESS; `research/data/robot_lines.jsonl` and
  `robot_line_values.jsonl` are refreshed in the same PR. Never call the net
  double dummy figure "near double dummy": the two sides' mistakes cancel in it.
  **Belt gets its own table**, from its own robots on its own boards:
  `python research/belt_play_check.py --out <belt_after>.jsonl --compare research/data/belt_lines.jsonl`
  (200 boards, about 8 minutes on 4 cores). It goes in the PR body next to
  the other one, with a row in ROBOT_PROGRESS's Belt section, and
  `<belt_after>.jsonl` is copied over `research/data/belt_lines.jsonl` in the
  same PR. `--set belt.NAME=VALUE` checks one Belt rule the same way.
- **Commit messages and PR descriptions carry no Claude session links and no
  "Generated with Claude Code" line.**
- **Robot bidding:** more conservative, not less; don't propose changes that
  bid game or accept invitations more often unless asked. Every call reads the
  whole auction, the opponents' calls included, and an artificial call is
  never read as natural. Values are judgement points (JP), not HCP, wherever
  the code has them.
- **Robot card play:** decisions use dummy once it is visible. An analysis of
  a robot mistake traces it to the rule in the code and says why the rule
  was wrong, not only which card was better.

## Docs

| doc | read it when |
|---|---|
| [REQUIREMENTS.md](docs/REQUIREMENTS.md) | deciding what to build (its "order to build" is the list of next updates; ROADMAP.md was retired 2026-12-08), or checking a change against what the app must do |
| [ROBOT_PROGRESS.md](docs/ROBOT_PROGRESS.md) | after measuring a robot change: add its row, kept or not |
| [ARCHITECTURE.md](docs/ARCHITECTURE.md) | changing the Python modules, alerts or escaping |
| [BIDDING.md](docs/BIDDING.md) | touching `gib.py` or any GIB constant |
| [BIDDING_PREVIOUS.md](docs/BIDDING_PREVIOUS.md) | touching `ai_bid`'s previous system (the fallback), or quoting a measurement: the two-metrics warning |
| [BIDDING_RESEARCH.md](docs/BIDDING_RESEARCH.md) | touching hand evaluation, `LENGTH_BONUS`/`GAME_TRICKS`, or tuning any constant: the noise floor |
| [CHALLENGE.md](docs/CHALLENGE.md) | touching challenge mode, grading or robot card play |
| [SOLVER.md](docs/SOLVER.md) | touching `bridge/solver/`, `research/solver-rs/` or the dataset |
| [FRONTEND.md](docs/FRONTEND.md) | working in `frontend/` |
| [HOSTING_AND_LOCAL_SAVES.md](docs/HOSTING_AND_LOCAL_SAVES.md) | changing where the site is hosted or browser-saved games |
| [ONLINE_PLAN.md](docs/ONLINE_PLAN.md) | planning accounts, saved hands or live tables |
| [MULTIPLAYER_PLAN.md](docs/MULTIPLAYER_PLAN.md) | working on the tables: how they work, protocol, storage, the Free plan budget, tests |
| [CHANGELOG.md](CHANGELOG.md) | writing a combined PR: one entry per version, in players' words |
| [archive/](docs/archive/README.md) | the full write-up behind a rule (BIDDING, CHALLENGE and MULTIPLAYER_PLAN as of 2026-12-19, ROBOT_PROGRESS rows by month), or a dated analysis; not current. Search it, with ROBOT_PROGRESS, before re-proposing a change |
| [BELT_BIDDING.md](docs/BELT_BIDDING.md) | touching `belt_bidding.py` or `beltBidding.ts`: Belt's own system, never GIB |
| [SHARED_BOARDS.md](docs/SHARED_BOARDS.md) | changing what finished boards the app shares, or reading them in Cloudflare |

When state changes, update the doc that owns it rather than growing this file.
