# Multiplayer: how the tables work

Play with friends, as it is built: two to four people at one table, robots in
the empty seats, by invite link and a name, no accounts. It runs on Cloudflare
(`server/cf/`, a Worker and one Durable Object per table) at
https://bridge.second-highest.workers.dev, deployed from main by the
`cloudflare` job in `pages.yml`. `server/` holds the table code Cloudflare runs
(`Tables`, `Store`) and a Node server for local development, the socket tests
and the bench; it is not deployed.

The history is in
[archive/2026-12-19-multiplayer-plan.md](archive/2026-12-19-multiplayer-plan.md):
the 2026-10-26 build plan, the homelab beta at `bridge.ettamei.com` (M1-M6,
retired 2026-11-22, with its container, Caddy, pull-based deploys and
`fetch-logs.sh`), the milestone write-ups and the first robot measurements on
Node and the container. [ONLINE_PLAN.md](ONLINE_PLAN.md) is the design for
accounts, which are not built.

## What a table does

- Two to four humans in any seats; robots in the rest. A table plays a
  sequence of fresh boards, dealer and vulnerability rotating as in solo play,
  with a running score and a Rematch (MP12).
- Every human sees their own hand, dummy once the opening lead is made, and
  the public auction and play. The table deals, holds the hands, checks every
  call and card, and runs the robots, which are the solo robots call for call.
- A human's alert reaches the opponents only; partner sees it after the board.
- After each board everyone sees all four hands, all alerts, the score and the
  replay, and the board is saved to each player's browser History.
- Reconnecting (a phone locking, a train tunnel) resumes the board exactly. A
  seat whose player has gone can be handed to a robot, and taken back.
- Declarer can claim (P10), checked by the table with the same code as solo.
- A table plays one game for good (BT10, 2026-12-22; SB5, 2026-12-24): second
  highest, Buy it or belt it when opened with `POST /tables?game=belt`, or
  Second highest, belted with `?game=second_highest_belt` (the game picked on
  Home). The game is kept on the table (`TableState.ruleset`) and on each board
  (`Board.ruleset`), written for any game but second highest, so every table and board stored
  before Belt reads as second highest. Under Belt the table refuses a pass that
  would pass out an undoubled bid, the highest card wins, the Belt robots
  (`engine/belt.ts`) play the empty seats, and History gets the board as Belt.
  The host can switch the game before board 1 (`game`), and later only with a
  rematch (`rematch` with `game`), so one score sheet never mixes two games.
  Under Second highest, belted the forced double is Belt's, the tricks and the
  robots' cards second highest's, and its robots bid Belt's system counting JP.
  `TABLE_GAMES` (`engine/rulesets.ts`) lists what a table takes (all three),
  and the protocol and `POST /tables` refuse the rest. The host's game pickers
  (`GamePicker.svelte`, in Change game and Rematch) list `TABLE_GAMES`.

Not built: accounts, friends, server-side history, chat, kibitzers, async
duplicate.

| decision | why |
|---|---|
| **The table is a pure TypeScript module, `frontend/src/lib/table/`**, shared by the host and the tests | Legality, visibility, robots and scoring are tested in plain Vitest with no server. The host is a thin shell. |
| **The rules come from `frontend/src/lib/engine/` as is**, bundled into the host | The fixture parity with Python covers the tables too. |
| **State is the deal plus an append-only event log** | Reconnect, replay and the saved record all derive from it. |
| **A client is sent only what its seat may see**, filtered on the server | Opening dev tools reveals nothing. |
| **A whole view after every change**, never deltas | A view is a few KB and a board about 60 changes; a reconnect is the same message as any update, so nothing can drift. |
| **Every view takes "my seat"** and rotates so you sit at the bottom | Rotating the deal instead (everyone South) would make compass names disagree between friends. |
| **Workers Free, no paid fallback, `*.workers.dev`** (the user, 2026-10-26) | See [The Free plan's budget](#the-free-plans-budget). |

## How a table works

### Joining

1. The host taps **Play with friends**. The app POSTs to `/tables`, which
   creates a table under a random id and returns the id and the host's
   **player token**.
2. The share link is `https://bridge.second-highest.workers.dev/#/t/<tableId>`.
   The id is 128 random bits as unpadded base64url, exactly 22 characters, so
   the link is the invitation. It goes out by the phone's share sheet
   (`navigator.share`, copy to clipboard as fallback).
3. A friend opens it, types a name (1-20 characters, cleaned like an alert),
   picks a free seat, and receives their own token.
4. Tokens live in `localStorage` under `shb-tables`, keyed by table id, and
   are sent as the first WebSocket message, never in a URL. Reopening the link
   on the same device takes the seat back.
5. The host can **lock** the table, **move** players and **remove** one. A
   leaked link can at worst fill an empty seat until the host locks or removes.

### Playing a board

- The host taps **Deal** once a human is seated. Empty seats, and seats whose
  player isn't connected, are robots.
- A human's intent is checked in this order: the sender holds a token for the
  table; it's their turn, or they're declarer playing dummy; it was made
  against the current state (`at`, the action count the client saw); the call
  or card is legal. A refused intent gets an `error` naming why and changes
  nothing.
- **A claim** (`{type: 'claim', tricks}`) comes only from declarer, on their
  side's lead with the trick empty. The browser checks it first (`claim.ts`, in
  a worker); the table checks it again with only the cards declarer can see. A
  claim with more than 8 tricks left (`CLAIM_MAX_LEFT`) is refused with no
  search: a long check cost the table seconds of CPU (the PR #83 review).
- **Who plays which hand**, as at a real table:

  | situation | who plays dummy |
  |---|---|
  | human declarer | that human plays both hands, even if dummy's seat is a friend's |
  | robot declarer, human partner is dummy | the robot plays both; the human watches |
  | human dummy, human declarer | declarer plays; dummy watches |

- **Robot pacing:** each robot action is its own tick, about 600 ms after the
  last event. On Cloudflare a tick is an alarm, never `setTimeout`.
- **Pauses are the client's business.** Each client keeps showing a finished
  trick (1.2 s, or until tapped, per its own fast-play setting), queueing what
  arrives meanwhile, so one slow reader never holds up the table.
- After trick 13 the table scores and sends every client the board as a
  `HistoryRecord`, saved to its History with the table id.
- **Next board:** each human taps **Ready**; the next board deals when every
  connected human is ready, or when the host taps **Deal now**.

### What each seat can see

| | before the opening lead | after the opening lead | after the board |
|---|---|---|---|
| own hand | yes | yes | yes |
| dummy | dummy's own player only | everyone | everyone |
| the other hands | no | no | everyone |
| calls and cards played | everyone | everyone | everyone |
| a human's alert | the two opponents | the two opponents | everyone |
| a robot's alert | everyone, pass reasons hidden (`liveAlerts`) | same | everyone, pass reasons too |

A robot's alert shown to its human partner is harmless: a robot can't use
unauthorised information. The bidding box's call meanings need no hidden
information and run in the browser. All of this is enforced in one function,
`viewFor(state, seat)` in `table/core.ts`, which `core.test.ts` scans at every
step of random tables for another hand's cards and partner's live alerts.

### Leaving and reconnecting

- On reconnect the client sends `hello` with its token and gets a fresh view;
  there is no other recovery path.
- A seat whose player has been gone **60 seconds** shows the others **Let a
  robot play**, at any point in the board. The player can **Take my seat back**
  at their next turn.
- If the host leaves, the host role passes to the longest-seated connected
  human, never a watcher.
- **Seats are fixed while a board is played** (`sit` and `stand` are refused
  mid-board): sitting in an empty seat would read its hand.
- **Robots play only while someone seated is connected**, so a table left to
  robots costs no CPU.
- Sockets drop routinely (a deploy, a phone sleeping, Wi-Fi to 5G); resuming
  from the token and the event log is the normal path. Both sides ping every
  **25 s**.
- A table where nobody has done anything but ping for 25 minutes closes its
  sockets with 4005 (`IDLE_CLOSE`), and the app shows "Still there?" with
  **Carry on**; seat and board are kept. An open socket keeps a Durable Object
  awake, and awake time is billed, so one forgotten tab can't spend the day.
- A week after a table was last played, its object's storage is deleted,
  boards and log included. Players keep finished boards in their History.

## Wire protocol

One file, `frontend/src/lib/table/protocol.ts`, imported by both sides. JSON
over the WebSocket; every message has a `type`. Versioned (`v: 1` in
`hello`): a stale cached app gets a clean "please reload" (close code 4000).
`parseClientMessage` accepts only these shapes, with no extra keys.

**Client to server:**

| type | fields | notes |
|---|---|---|
| `hello` | `v`, `token?` | first message; without a token you see the table as a watcher |
| `join` | `name` | 1-20 characters, cleaned (`cleanName`); answered by `welcome` with your token |
| `sit` | `seat` | an empty seat; also how you move between boards |
| `stand` | | your seat goes to a robot |
| `deal` | | after a board: you're ready; the host's deals at once |
| `call` | `id`, `at`, `call`, `alert?` | `alert` cleaned with `cleanAlert` on the server too |
| `card` | `id`, `at`, `seat`, `card` | `seat` is your own or, as declarer, dummy |
| `claim` | `id`, `at`, `tricks` | declarer only, on lead |
| `rematch` | `game?` | host only: the score sheet empties and board 1 deals again, of `game` if given (a new game is always a new match) |
| `game` | `game` | host only, before the first board: the table's game (`second_highest`, `belt` or `second_highest_belt`) |
| `robot` | `seat` | a seat whose player has been gone 60 s goes to a robot |
| `reclaim` | | take your seat back from the robot |
| `lock` | `locked` | host only |
| `remove` | `player` | host only |
| `ping` | | answered with `pong` |

`id` is a client-chosen intent id: a repeated id (a double tap, a resend after
reconnect) is answered with the original outcome and applied once. `at` is the
number of actions on the board the client saw; anything else is `stale`.
`protocol.ts` is the authority on the exact shapes (the problem report, `report`,
and the page's errors, `oops`, are there too).

**Server to client:** `welcome` (`playerId`, null for a watcher; `token` on
`join`), `view` (the seat's whole `TableView`: seats and presence, the board as
this seat may see it, the match's score sheet, and once the board is over its
`HistoryRecord`), `error` (`id?`, `code` such as `not_your_turn`, `illegal`,
`stale`, `locked`, `full`, `not_host`, `bad_token`, `version`, and `message`),
`pong`.

Inbound messages are capped at 2 KB and 20 a second per socket; past either the
socket is closed. Open sockets are capped at 8 per address per table.

## Storage

`server/src/store.ts`, on SQLite either way: the Durable Object's own SQLite on
Cloudflare (through `Sql`, `server/src/sql.ts` and `server/cf/src/do-sql.ts`),
`node:sqlite` in WAL mode on the Node dev server, where one file holds every
table. `table_id` leads every key either way.

| table | holds |
|---|---|
| `tables` | `created_at`, `last_active`, and the meta as JSON: host, lock, board number, players with their token hashes (SHA-256; a token is never stored) and seats, the match's score sheet |
| `boards` | each board (deal, dealer, vulnerability; server only) and, once done, its `HistoryRecord` |
| `events` | one action a row, `without rowid`, with its time (`ts`) and for a robot how long it thought (`ms`) |
| `log` | what happened around the play: see [Game logs](#game-logs). Its two indexes are left out in a Durable Object, which holds one table and pays a row written per index |

The schema is lean on purpose, because rows written is the Free plan's binding
limit: the events key is the table itself, an alert is a column of its call's
event, and intent ids are checked against the current board's events in memory
rather than a unique index.

A table's in-memory state is lost when the object is evicted. The host rebuilds
it from `boards` and `events` before handling anything (`replay(deal, events)`
in `core.ts`, the same function the tests use), and pending robot ticks are
re-derived from the replayed state, never stored.

### Game logs

Kept for reviewing games, finding bugs and watching performance. There's no
privacy policy, so the log keeps names, not addresses.

- **Every action, timed**: each `events` row has `ts` and, for a robot, `ms`,
  enough to tell a slow robot from a slow network or a slow person.
- **The `log` table**, one row per happening by table, board and player:
  `created`, `joined`, `back`, `gone`; `sit`, `stand`, `deal`, `robot`,
  `reclaim`, `lock`, `remove`, `dealt`, `finished`; trouble (`refused` with its
  code, `bad_message`, `rate_closed`, `robot_error` with its stack); and from
  the page, `report` and `client_error`. `created`,
  `dealt` and `robot_error` say which game it was. A failed log write never stops a game.
- **"Report a problem"**: the flag in the seat strip, or a link in the lobby,
  opens a note (500 characters at most), sent with what only the page knows
  (layout, size, user agent, build, the board and action count it shows). The
  table stores it beside its own `viewFor` of that moment, which tells a
  drawing bug from a state bug. The page also sends its uncaught errors, each
  once and five at most; a socket's reports and errors together stop at 10.
  The note is cleaned (`cleanNote`) and never shown in the app.
- **Reading it**: on the Node server, `node server.js export` (`--since
  7d|36h|<date>`, `--table <id>`, `--lin`) prints each board's deal, timed
  actions and LIN, the log and stats. On Cloudflare each table's log stays in
  its own object, and there is no export yet; Workers Logs has the console
  output.

## What a robot costs

Measured with `npm run bench` in `server/` (`src/bench.ts` over
`src/bench-core.ts`: 200 seeded robot boards through the table core,
`clearPositionMemo()` as each ends, the searches on the WebAssembly solver as
on the Cloudflare tables; `--belt` and `--belted` for the other two games),
Node 22 on the cloud container, 2026-12-23. "wait" is the robots' cards between two of South's
added up: what a person waits at a solo table, where the robots play in the
page one after another. The bench hashes every call and card, so a speed-up
shows it plays the same (200 boards: `364f061d`, `--belt` `495a694e`,
`--belted` `3b656643`). Second highest and belted search from trick 5 since
v0.1.19-alpha ([CHALLENGE.md](CHALLENGE.md)); their figures are from a
container about a fifth faster than the "before" column's.

| second highest | median | p95 | p99 | worst | p99 / worst before |
|---|---|---|---|---|---|
| a call | 0.07 ms | 0.3 | 3 | 164 ms | 4 / 635 ms |
| a card | 0.3 ms | 11 | 52 | 359 ms | 588 / 4,127 ms |
| a solo wait | 0.9 ms | 34 | 141 | 437 ms | 1,498 / 4,139 ms |
| a whole robot board | 132 ms | 348 | 561 | 822 ms | 5,557 / 6,482 ms |

| Belt | median | p95 | p99 | worst | p99 / worst before |
|---|---|---|---|---|---|
| a card | 0.8 ms | 6 | 24 | 199 ms | 670 / 12,262 ms |
| a solo wait | 1.6 ms | 21 | 100 | 235 ms | 2,329 / 14,422 ms |
| a whole robot board | 85 ms | 238 | 360 | 374 ms | 16,146 / 16,593 ms |

"Before" is the code before this work (`083aea5`), whose robots searched from
trick 6: a whole board took 1,210 ms at the median, Belt's 936. On the new
solver the same cards took 93 ms a board, a card 26 ms at p99 and 275 ms at
worst (hash `188064a5`); the rest is the search from trick 5. Second highest,
belted plays second highest's cards: a card takes 43 ms at p99 and 676 ms at
worst, a board 123 ms.

At phone speed, `node bench-phone.mjs 100 4` (the same boards in headless
Chromium, CPU slowed 4x, the DevTools mid-range phone):

| 100 boards, 4x slower | card p99 | card worst | wait p95 | wait p99 | wait worst | board median |
|---|---|---|---|---|---|---|
| second highest, v0.1.18-alpha | 1,534 ms | 5.7 s | 1,217 ms | 3,708 ms | 15.6 s | 3.3 s |
| the new solver, search from trick 6 as before | 142 ms | 0.8 s | 110 ms | 588 ms | 1.7 s | 0.5 s |
| second highest, now (from trick 5) | 235 ms | 1.2 s | 166 ms | 665 ms | 1.7 s | 0.6 s |
| Belt, before | 3,769 ms | 37 s | 2,156 ms | 9,704 ms | 50 s | 4.4 s |
| Belt, now | 161 ms | 1.0 s | 128 ms | 660 ms | 1.6 s | 0.5 s |
| Second highest, belted, now | 180 ms | 1.5 s | 166 ms | 789 ms | 2.1 s | 0.5 s |

The v0.1.18-alpha row is the app as it shipped, whose robots searched fewer
cards (no `SAMPLED_DEFENCE_PLAY`).

What made the difference: the solver ([SOLVER.md](SOLVER.md#the-rust-engine)),
then the engine's own repeated work ([FRONTEND.md](FRONTEND.md), "Where the
port isn't line for line"). In second highest, four in five of the slowest 1%
of cards are now at trick 5, where the search starts: 60% of their time is the
solver's, a third goes on asking what a penalty double would mean
(`doubleIsFree`: 4,000 sampled hands for an auction it has not seen). Belt's
are all solver.

- **Memory is the limit that matters.** A Cloudflare isolate has 128 MB. The
  bit search's shared position memory (`SHARED_POSITIONS`) holds about 1 MB a
  board (169 MB after 200 boards without clearing), so `clearPositionMemo()`
  (`ai.ts`, mirrored as `ai.clear_position_memo`) runs when a board ends: a
  position's value doesn't depend on who looks, so it changes no card. It
  clears the auction replays too, which are the board's. Since 2026-12-23 the
  Cloudflare tables' searches all run on the WebAssembly solver, whose table
  is 2 MB, and fill no position memory; the Node server still needs the
  clearing. Retained heap is 28 MB after 200 boards.
- **CPU is no limit at a table.** The 600 ms pacing hides the cards (the worst
  of second highest's 10,296 takes 359 ms; one of belted's 10,088 goes past it,
  676 ms), and each robot move is its own alarm with its own CPU allowance. A
  solo table has no pacing to hide behind: the page plays the robots' cards in
  a row (the "wait" rows above).
- Rerun the bench before quoting these. Robot CPU on Cloudflare itself isn't
  measured: workerd doesn't enforce the limits, and its timers don't advance
  during a move, so the log's robot `ms` reads 0 there.

## The Free plan's budget

Daily limits reset at 00:00 UTC; past one, that kind of operation fails until
the reset. Measured in workerd (`npm test` in `server/cf`, one person and three
robots): **124-140 rows written and 57-68 alarms a board.** Each alarm set
counts as a row written and each alarm run as a request, so a board is about
190 rows written.

| Free limit | a board costs | so Free carries |
|---|---|---|
| Rows written, 100,000 a day | ~190 | **~500 boards a day: the binding limit** |
| Requests, 100,000 a day (alarms count; incoming WebSocket messages count 1 in 20) | ~60 alarms plus connects | ~1,500 boards a day |
| Duration, 13,000 GB-s a day | billed while an object is awake, i.e. while someone is connected | ~28 table-hours a day |
| Durable Object CPU, 30 s an invocation | one robot decision an alarm | not a constraint |
| Memory, 128 MB an isolate | ~1 MB a board until cleared | fine, with `clearPositionMemo()` |
| Rows read, 5 million a day; storage, 5 GB | a wake replays one board, ~62 events; a record is a few KB and tables delete themselves | not a constraint |

**Resting** (`server/cf/src/resting.ts`): a spent daily limit shows "The table
server is resting" and when it comes back (00:00 UTC, in the reader's time), on
the home screen and at the table, which looks again every five minutes. A write
or call into an object past a limit throws; `isResting` recognises the error by
its wording (an unrecognised one is logged) and the table closes its sockets
with 4003 (`RESTING_CLOSE`). Past the Worker's own request limit Cloudflare
answers with its 1027 page before this code runs, so the app asks `/healthz`
after three failed connects and reads a 429 that isn't this server's JSON as
resting. `/healthz` calls the `Limiter` object, so a spent Durable Object
allowance answers 503 `resting` there.

The allowance is guarded against scripts (2026-12-02 security scan): every
Worker path counts against 60 requests a minute an address (`PER_ADDRESS`,
Cloudflare's rate-limiting binding; over it is a JSON 429, not read as
resting); a `/healthz` answer is reused for 5 s per Worker instance; table
creation is limited to 10 an hour an address and 50 a day site-wide
(`TABLES_PER_DAY`, counted in the `Limiter`'s own SQLite so an eviction can't
reset it).

## M7, built 2026-11-18

The Cloudflare host. The user set up the workers.dev subdomain
`second-highest`, an API token (Workers Scripts Edit, Account Settings Read, no
zones) and the Account ID as secrets of the GitHub environment `cloudflare`,
which only main may use.

- `server/cf/src/worker.ts` routes `POST /tables`, `/tables/<id>/ws`, `/visit`,
  `/boards` and `/healthz`, with the Origin check, the id check and the limits
  above; everything else is the site's static assets (`npm run site` builds
  them with the socket origin in the CSP and copies `_headers`, which sends the
  CSP and `frame-ancestors 'none'`).
- `server/cf/src/table-object.ts` is one Durable Object per table running the
  **same** `Tables` and `Store` as the Node server. Sockets use the ordinary
  accept, not the Hibernation API: `Tables` keeps each socket's state in
  memory, so the idle close above bounds the awake time instead.
- Every timer of a table goes through `AlarmClock` (`alarm-clock.ts`), which
  sets the object's one alarm for the earliest, so each robot move is its own
  invocation. With no timer pending, the alarm is the table's expiry.
- A socket to a well-formed id that was never created answers 404 without
  creating a database.
- **Visitor counts** (`visits.ts`): one Workers Analytics Engine point (dataset
  `bridge_visits`) per page load (the site's `sendBeacon` to `POST /visit`,
  `VITE_VISITS=1`), per table created and per socket opened. A point holds the
  event, the country, an outside referrer's host and a day's visitor mark (16
  bits of SHA-256 of day, address and browser): no cookies, no address. A created
  table's point also holds its game, and a refused shared board is a point of its
  own (reason, game, app version; no country or mark). Read
  with Actions > **Visitor counts**, or `npm run visitors` in `server/cf`; both
  need `CLOUDFLARE_ANALYTICS_TOKEN` beside the deploy secrets.
- **Shared boards** (`boards.ts`, `grading.ts`): finished solo, challenge and
  training boards, anonymous, into the D1 database `bridge_boards`; see
  [SHARED_BOARDS.md](SHARED_BOARDS.md). The Worker checks them against both
  deal libraries, so unlike the table code it does import `engine/challenge.ts`:
  `wrangler.jsonc` and `server/cf/vitest.config.ts` alias `$root` for it.

## The beta copy

Built 2026-12-28 (the user asked for a place to try new features before they
go live). A second Worker, `bridge-beta`, serves the same game at
**https://bridge-beta.second-highest.workers.dev**. Every pull request into
main from a branch of this repository goes there once the web app's build and
tests and the server's tests pass (`pages.yml`, the `beta` job; it doesn't
wait for the Python suite). The owner tries the combined PR there, on a phone,
tables included, then merges it to go live. The beta shows the last PR pushed.
"Run workflow" with **beta** ticked puts any branch there.

It shares nothing with the live site. `wrangler.jsonc`'s `env.beta` restates
every binding with its own store: its own Durable Objects (tables and the
`Limiter`'s daily counts), the D1 database `bridge_beta_boards`, the visit
dataset `bridge_beta_visits`, its own rate-limit namespace (1002) and
`ALLOWED_ORIGINS`. `npm run site:beta` (`server/cf/site.mjs`) builds the site
with the beta's socket address in its CSP, and `smoke.mjs` checks that the
deployed CSP names the site's own address. `npm run boards` and
`npm run visitors` read the live site's data only. The live deploy names its
environment (`wrangler deploy --env=""`), so it can never land on the beta.

**Free plan.** A second Worker (of 100) and a second D1 database (of 10) cost
nothing. The daily limits in [the budget](#the-free-plans-budget) are the
account's, so beta boards come out of the live site's ~500 a day; one person
testing uses a few dozen.

**Set up once (the owner):** in GitHub, Settings, Environments, New
environment `beta`, with the secrets `CLOUDFLARE_API_TOKEN` and
`CLOUDFLARE_ACCOUNT_ID` (the same values as `cloudflare`'s) and no branch
rule, since PR branches deploy it. The first deploy creates the Worker, its D1
database and dataset; nothing is needed in Cloudflare. A Worker secret such as
`TEST_CODE` is per Worker: set it on `bridge-beta` too if the beta needs it.
To roll the beta back: `npx wrangler rollback --env beta`.

## When a deploy goes wrong

Each push to main deploys the Worker and the site together (`pages.yml`, the
`cloudflare` job), then `server/cf/smoke.mjs` checks the live site at that
commit: the page and its security headers, every script and worker it loads,
the solver's `.wasm` served as `application/wasm`, and `/healthz` (one call
into a Durable Object). It retries for a minute, then fails the job with what
failed; GitHub emails the owner. It plays no board and sends no visit, so the
visit count and shared boards stay players' own. Run it by hand with
`node smoke.mjs https://bridge.second-highest.workers.dev [sha]` from `server/cf/`.

A failed check leaves the new version live. To go back:

1. **Roll back** to the version before (Worker and site are one version, since
   the site is the Worker's static assets): from `server/cf/`, with the
   `cloudflare` environment's token, `npx wrangler deployments list --env=""` to see
   the versions, then `npx wrangler rollback --env="" --message "why"` for the previous
   one (or `npx wrangler rollback <version-id>`). The dashboard does the same:
   Workers & Pages > bridge > Deployments > Rollback. It takes seconds.
2. **Then fix forward**: revert the commit on main (a PR, as always); the next
   deploy replaces the rollback.

A rollback does not undo storage: D1 rows written by the bad version stay, and
a Durable Object keeps what it saved, so a version that changes stored shapes
must still read the older ones (REQUIREMENTS E9). Tables already open reconnect
to the version they find; a page whose protocol differs from the server's is told to reload
(`PROTOCOL_VERSION`).

## Code map

- `frontend/src/lib/table/core.ts`: the pure table. `TableState` (deal and
  events), `applyIntent`, `nextRobotAction`, `viewFor`, `finishedRecord`,
  `replay`. Knows nothing of sockets or Svelte.
- `frontend/src/lib/table/protocol.ts`: the messages.
- `frontend/src/lib/table/remote.svelte.ts`: `RemoteTable`, the browser's
  client: the latest view, the socket, the reconnect loop (1, 2, 4, 8 s, then
  every 15 s), the trick-display queue and the outbox of unacknowledged
  intents. `RemoteView.svelte` is the lobby and the strip.
- `frontend/src/lib/alerts.ts`: `liveAlerts` and `robotAlerts`, pure, called by
  both `Game` and `core.ts`, so a table can't show a different set than solo.
- `tableModel.svelte.ts` reads a `TableSource` that `Game` and `RemoteTable`
  both implement; the views place seats with `rotate(seat, mySeat)`.
  `HowToPlayView` and `AuctionGrid` keep fixed compass order.
- `server/src/tables.ts`: `Tables`, the host around the core: open tables,
  connections and presence, intent ids answered once, robot ticks, host
  hand-off, away checks, persistence after every change, `clearPositionMemo()`
  as each board ends. A connection is anything with `send` and `close`.
- `server/src/store.ts`, `sql.ts`, `limits.ts`, `export.ts`, `bench.ts`; the
  Node host in `server.ts` and `main.ts` (`PORT`, `HOST`, `BRIDGE_DB`,
  `PUBLIC_DIR`, `ALLOWED_ORIGINS`, `TRUSTED_PROXY`, `BRIDGE_DEV=1` for a dev
  machine).
- `server/build.mjs` bundles the engine into the Node server and **fails if the
  challenge deal library rides along**: the table code must not import
  `engine/challenge.ts`.

## Tests

- `frontend/src/lib/table/core.test.ts`: **parity with solo** (a table with one
  human at South making a `Game`'s calls and cards gets identical robot calls,
  alerts, cards and score), **no leaks** (random tables with 1-4 people and a
  watcher, every view at every step scanned for another hand's cards and
  partner's live alerts), refusals, robot takeover and hand-back, and LIN round
  trips of finished records.
- `remote.test.ts`: `RemoteTable` against an in-process server on the real core.
- `server/` `npm test`: a real server on a random port with a temporary SQLite
  file: a full board over a socket, reconnect, another seat's token refused,
  Origin refused, oversized, flooding and too many sockets closed, a restart
  mid-board resuming with robot turns re-derived, the expiry sweep, and the
  bundle without `solved_deals`.
- `server/cf` `npm test`: the Worker in workerd, rows written and alarms per
  board, idle close, resting. Needs `npm run wasm` in `frontend/` first (the
  table object imports the solver for claims).

## Security

- Hands exist only in the table's memory and storage and in `viewFor`'s output.
- Player tokens: 128 random bits, sent in the first message only, stored
  hashed, revocable by the host.
- Every string from a client (names, alerts, the problem note) is
  length-limited and cleaned on the server and rendered with Svelte's escaping;
  the ban on `{@html}` covers every component.
- `Origin` is checked on the WebSocket upgrade and on `POST /tables`; message
  size and rate limits per socket; the request and table-creation limits above.
- **No request ends the process**: every HTTP, upgrade, socket and timer
  handler is caught and logged; a stored table that doesn't load is one lost
  table, and a robot that throws stops its table only.
- No secrets in the repo: the deploy token lives in the `cloudflare` GitHub
  environment.

## Later

Each its own plan when it's next: **accounts** ([ONLINE_PLAN](ONLINE_PLAN.md)
Phase 1, then a table accepts an account token in place of a player token),
**friends** and "invite to my table", **async duplicate** (friends play the
same fresh deals at their own tables), a game-log export on Cloudflare, chat
(presets first; free text is another escaping surface), kibitzers.
