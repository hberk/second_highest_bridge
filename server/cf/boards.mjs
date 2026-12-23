// The shared finished boards (src/boards.ts), read back from D1 over
// Cloudflare's API and printed as Markdown tables; `--out file.jsonl` also
// writes every row in the window, one JSON object a line, for research/.
//
//   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_D1_TOKEN=... npm run boards [days|all] [--out boards.jsonl]
//
// The "Shared boards" workflow also runs it every day with `all` and
// publishes the tables as STATS.md on the repository's `stats` branch, which
// the app links to (shareRecord.ts, STATS_URL).
//
// The token needs only Account > D1 > Read. The "Shared boards" workflow
// (.github/workflows/boards.yml) runs this with the `cloudflare` environment's
// secrets, shows the tables on its run page and attaches the rows. The same
// queries can be pasted into the dashboard's D1 console (docs/SHARED_BOARDS.md).
import { writeFileSync } from 'node:fs';

const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_D1_TOKEN;
const args = process.argv.slice(2);
const outAt = args.indexOf('--out');
const out = outAt >= 0 ? args.splice(outAt, 2)[1] : null;
const all = args[0] === 'all';
const days = Math.max(1, Math.min(3650, Number(args[0] ?? 30) || 30));
if (!account || !token) {
  console.error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_D1_TOKEN (Account > D1 > Read).');
  process.exit(1);
}

const api = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database`;
async function call(url, init) {
  const res = await fetch(url, { ...init, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.success === false) throw new Error(`D1 answered ${res.status}: ${JSON.stringify(body.errors ?? body).slice(0, 300)}`);
  return body.result;
}
const dbs = await call(`${api}?name=bridge_boards`);
const db = dbs.find((d) => d.name === 'bridge_boards');
if (!db) {
  console.log('No `bridge_boards` database yet: the deploy makes it, and the first shared board makes its table.');
  process.exit(0);
}
async function sql(query, params = []) {
  const [r] = await call(`${api}/${db.uuid}/query`, { method: 'POST', body: JSON.stringify({ sql: query, params }) });
  return r.results;
}

const since = all ? '1 = 1' : `day >= date('now', '-${days} days')`;
const span = all ? 'all time' : `last ${days} days`;
const n = (v, d = 0) => (v === null || v === undefined ? '' : Number(v).toFixed(d));
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map((_, i) => (i ? '--:' : '---')).join('|')}|`,
  ...(rows.length ? rows.map((r) => `| ${r.join(' | ')} |`) : [`| (none yet) |${head.slice(1).map(() => ' |').join('')}`])];

let perDay;
try {
  perDay = await sql(`SELECT day, mode, COUNT(*) AS n FROM boards WHERE ${since} GROUP BY day, mode ORDER BY day DESC`);
} catch (e) {
  if (/no such table/.test(String(e))) {
    console.log('No boards shared yet: the table is made when the first one arrives.');
    process.exit(0);
  }
  throw e;
}
// The game (src/boards.ts `ruleset`): rows from before 2026-12-21 have none
// and are second highest. A table from before then has no such column until
// the first board shared after it arrives. Any other failure stops the
// report: read as "no column", it would count Belt boards as second highest.
let hasGame = true;
try {
  await sql('SELECT ruleset FROM boards LIMIT 1');
} catch (e) {
  if (!/no such column/i.test(String(e))) throw e;
  hasGame = false;
}
const GAMES = [
  { key: 'second_highest', name: 'Second highest', where: hasGame ? "COALESCE(ruleset, 'second_highest') = 'second_highest'" : '1 = 1',
    challengeIds: 'data/solved_deals.json', trainingIds: 'data/training_deals.json' },
  { key: 'belt', name: 'Buy it or belt it', where: hasGame ? "ruleset = 'belt'" : '1 = 0',
    challengeIds: 'data/belt_challenge_deals.json', trainingIds: 'data/belt_training_deals.json' },
  { key: 'second_highest_belt', name: 'Second highest, belted', where: hasGame ? "ruleset = 'second_highest_belt'" : '1 = 0',
    challengeIds: 'data/belted_challenge_deals.json', trainingIds: 'data/belted_training_deals.json' },
];
const byDay = new Map();
const zero = () => ({ solo: 0, challenge: 0, training: 0, belt: 0, belted: 0 });
for (const r of perDay) {
  const d = byDay.get(r.day) ?? byDay.set(r.day, zero()).get(r.day);
  if (r.mode in d) d[r.mode] = r.n;
}
if (hasGame) {
  for (const r of await sql(`SELECT day, COUNT(*) AS n FROM boards WHERE ruleset = 'belt' AND ${since} GROUP BY day`)) {
    (byDay.get(r.day) ?? byDay.set(r.day, zero()).get(r.day)).belt = r.n;
  }
  for (const r of await sql(`SELECT day, COUNT(*) AS n FROM boards WHERE ruleset = 'second_highest_belt' AND ${since} GROUP BY day`)) {
    (byDay.get(r.day) ?? byDay.set(r.day, zero()).get(r.day)).belted = r.n;
  }
}
const lines = [`## Shared boards, ${span} (UTC)`, '',
  'Every finished board played at https://bridge.second-highest.workers.dev with sharing on, anonymously:',
  'the cards, calls, play and scores, with no name or id. What is collected and why: docs/SHARED_BOARDS.md.', ''];
const tot = zero();
for (const d of byDay.values()) for (const k of Object.keys(tot)) tot[k] += d[k];
lines.push(`${tot.solo + tot.challenge + tot.training} boards: ${tot.solo} solo, ${tot.challenge} challenge, ${tot.training} bidding training`
  + ` (${tot.belt} of them Buy it or belt it, ${tot.belted} Second highest, belted).`, '');
lines.push(...table(['day', 'solo', 'challenge', 'training', 'of them Belt', 'belted'],
  [...byDay].slice(0, 31).map(([day, d]) => [day, d.solo, d.challenge, d.training, d.belt, d.belted])), '');

for (const game of GAMES) {
  const w = `${game.where} AND ${since}`;
  const [challenge, deals, training, trainingDeals, downs] = await Promise.all([
    sql(`SELECT COUNT(*) AS n, AVG(margin) AS margin, SUM(margin > 0) AS won, SUM(margin < 0) AS lost,
         AVG(your_bidding_loss) AS ybl, AVG(your_play_loss) AS ypl, AVG(robot_bidding_loss) AS rbl, AVG(robot_play_loss) AS rpl
         FROM boards WHERE mode = 'challenge' AND ${w}`),
    sql(`SELECT deal_id, COUNT(*) AS n, AVG(margin) AS margin, AVG(robot_bidding_loss) AS rbl, AVG(robot_play_loss) AS rpl
         FROM boards WHERE mode = 'challenge' AND ${w} GROUP BY deal_id ORDER BY AVG(margin) DESC LIMIT 15`),
    sql(`SELECT COUNT(*) AS n, AVG(you) AS you, AVG(robot) AS robot, AVG(par) AS par, SUM(margin > 0) AS won, SUM(margin < 0) AS lost
         FROM boards WHERE mode = 'training' AND ${w}`),
    sql(`SELECT deal_id, COUNT(*) AS n, AVG(margin) AS margin, AVG(par - robot) AS robot_short
         FROM boards WHERE mode = 'training' AND ${w} GROUP BY deal_id ORDER BY AVG(margin) DESC LIMIT 15`),
    sql(`SELECT contract, COUNT(*) AS played, SUM(tricks < CAST(substr(contract, 1, 1) AS INTEGER) + 6) AS down
         FROM boards WHERE mode IN ('solo', 'challenge') AND declarer IN ('North', 'East', 'West') AND ${w}
         GROUP BY contract HAVING played >= 3 ORDER BY 1.0 * down / played DESC, played DESC LIMIT 15`),
  ]);
  const c = challenge[0], t = training[0];
  lines.push(`## ${game.name}`, '');
  lines.push('### Challenge: players against the robot', '',
    `${c.n} boards: players beat the robot on ${c.won ?? 0}, lost on ${c.lost ?? 0}; average margin ${n(c.margin, 1)} (positive: the player did better).`, '',
    ...table(['loss against par (average)', 'bidding', 'play'], c.n ? [['players', n(c.ybl, 1), n(c.ypl, 1)], ['robot', n(c.rbl, 1), n(c.rpl, 1)]] : []), '');
  lines.push(`Deals where players beat the robot most (${game.challengeIds} ids):`, '',
    ...table(['deal', 'boards', 'avg margin', 'robot bidding loss', 'robot play loss'],
      deals.map((r) => [r.deal_id, r.n, n(r.margin), n(r.rbl), n(r.rpl)])), '');
  lines.push('### Bidding training', '',
    `${t.n} boards: players' average ${n(t.you)}, the robots' ${n(t.robot)}, par ${n(t.par)}; players beat the robots on ${t.won ?? 0}, lost on ${t.lost ?? 0}.`, '',
    `Deals where players out-bid the robots most (${game.trainingIds} ids):`, '',
    ...table(['deal', 'boards', 'avg margin', 'robots short of par'], trainingDeals.map((r) => [r.deal_id, r.n, n(r.margin), n(r.robot_short)])), '');
  lines.push('### Robot declarers: contracts that go down most (3 or more boards)', '',
    ...table(['contract', 'played', 'down', 'share'], downs.map((r) => [r.contract, r.played, r.down, `${n(100 * r.down / r.played)}%`])), '');
}
// Suit play: its own table, made when the first puzzle arrives. Its
// `ruleset` column (2026-12-22) arrives with the first puzzle shared after
// it, as boards' did; until then every row is second highest's.
let suitTable = true, suitGame = true;
try {
  await sql('SELECT ruleset FROM suit_plays LIMIT 1');
} catch (e) {
  if (/no such table/i.test(String(e))) suitTable = false;
  else if (/no such column/i.test(String(e))) suitGame = false;
  else throw e;
}
const SUIT_GAMES = [
  { name: 'Suit play (second highest)', ids: 'data/suit_puzzles.json',
    where: suitGame ? "COALESCE(ruleset, 'second_highest') = 'second_highest'" : '1 = 1' },
  { name: 'Suit play (Buy it or belt it)', ids: 'data/belt_suit_puzzles.json', where: suitGame ? "ruleset = 'belt'" : '1 = 0' },
];
let suitPlayed = 0;
for (const g of SUIT_GAMES) {
  const w = `${g.where} AND ${since}`;
  const [suitLevels, suitPuzzles] = suitTable ? await Promise.all([
    sql(`SELECT level, COUNT(*) AS n, AVG(made) AS made, AVG(kept >= 0.9999) AS best, AVG(kept) AS kept, AVG(difficulty) AS difficulty
         FROM suit_plays WHERE ${w} GROUP BY level ORDER BY AVG(difficulty)`),
    sql(`SELECT puzzle_id, level, difficulty, best, COUNT(*) AS n, AVG(made) AS made, AVG(kept >= 0.9999) AS found, AVG(kept) AS kept
         FROM suit_plays WHERE ${w} GROUP BY puzzle_id HAVING n >= 3 ORDER BY AVG(kept >= 0.9999), difficulty DESC LIMIT 15`),
  ]) : [[], []];
  suitPlayed += suitLevels.length;
  lines.push(`## ${g.name}`, '',
    'Per level: how often players made the target, found the best line (every card kept its chance), and the share of the best chance their cards kept.', '',
    ...table(['level', 'puzzles played', 'made', 'best line', 'chance kept', 'avg difficulty'],
      suitLevels.map((r) => [r.level, r.n, `${n(100 * r.made)}%`, `${n(100 * r.best)}%`, `${n(100 * r.kept)}%`, n(r.difficulty, 2)])), '',
    `Puzzles players find hardest (3 or more plays; ${g.ids} ids):`, '',
    ...table(['puzzle', 'level', 'difficulty', 'plays', 'best line found', 'made', 'best line makes'],
      suitPuzzles.map((r) => [r.puzzle_id, r.level, n(r.difficulty, 2), r.n, `${n(100 * r.found)}%`, `${n(100 * r.made)}%`, `${n(100 * r.best)}%`])), '');
}
console.log(lines.join('\n'));

if (out) {
  const rows = await sql(`SELECT * FROM boards WHERE ${since} ORDER BY id`);
  writeFileSync(out, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  console.error(`${rows.length} rows written to ${out}`);
  const suit = suitPlayed ? await sql(`SELECT * FROM suit_plays WHERE ${since} ORDER BY id`) : [];
  const suitOut = out.replace(/(\.jsonl)?$/, '-suit.jsonl');
  writeFileSync(suitOut, suit.map((r) => JSON.stringify(r)).join('\n') + (suit.length ? '\n' : ''));
  console.error(`${suit.length} Suit play rows written to ${suitOut}`);
}
