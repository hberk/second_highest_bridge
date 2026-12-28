// The Cloudflare site's visitor counts (src/visits.ts), read back from
// Analytics Engine's SQL API and printed as Markdown tables:
//
//   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_ANALYTICS_TOKEN=... npm run visitors [days]
//
// The token needs only Account > Account Analytics > Read. The "Visitor
// counts" workflow (.github/workflows/visitors.yml) runs this with the
// `cloudflare` environment's secrets and shows the tables on its run page.
// Analytics Engine keeps three months; `days` is 30 by default.
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
const token = process.env.CLOUDFLARE_ANALYTICS_TOKEN;
const days = Math.max(1, Math.min(90, Number(process.argv[2] ?? 30) || 30));
if (!account || !token) {
  console.error('Set CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_ANALYTICS_TOKEN (Account Analytics: Read).');
  process.exit(1);
}

async function sql(query) {
  const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/analytics_engine/sql`, {
    method: 'POST', headers: { authorization: `Bearer ${token}` }, body: `${query} FORMAT JSON`,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Analytics Engine answered ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text).data;
}

const since = `timestamp > NOW() - INTERVAL '${days}' DAY`;
// blob1 event, blob2 country, blob3 the day's visitor mark, blob4 referrer,
// blob5 a table's or a refused board's game, blob6 why it was refused, blob7
// the app that sent it, blob8 '1' for a returning browser (visits.ts, BLOBS).
// double1 is how many boards. _sample_interval undoes sampling, which only starts
// far above this site's traffic.
const [byVisitor, countries, referrers, games, refused] = await Promise.all([
  sql(`SELECT toStartOfInterval(timestamp, INTERVAL '1' DAY) AS day, blob1 AS event, blob3 AS visitor,
       blob8 AS returning, SUM(_sample_interval) AS n, SUM(_sample_interval * double1) AS boards FROM bridge_visits
       WHERE ${since} AND blob1 IN ('view', 'board', 'create', 'join') GROUP BY day, event, visitor, returning`),
  sql(`SELECT blob2 AS country, SUM(_sample_interval) AS n FROM bridge_visits
       WHERE ${since} AND blob1 = 'view' GROUP BY country ORDER BY n DESC LIMIT 15`),
  sql(`SELECT blob4 AS referrer, SUM(_sample_interval) AS n FROM bridge_visits
       WHERE ${since} AND blob1 = 'view' AND blob4 != '' GROUP BY referrer ORDER BY n DESC LIMIT 15`),
  sql(`SELECT blob5 AS game, SUM(_sample_interval) AS n FROM bridge_visits
       WHERE ${since} AND blob1 = 'create' GROUP BY game ORDER BY n DESC`),
  sql(`SELECT blob6 AS reason, blob5 AS game, blob7 AS app, SUM(_sample_interval * double1) AS n FROM bridge_visits
       WHERE ${since} AND blob1 = 'refused' GROUP BY reason, game, app ORDER BY n DESC LIMIT 30`),
]);

const perDay = new Map();
const row = (day) => perDay.get(day) ?? perDay.set(day, { view: 0, visitors: new Set(), back: new Set(), boards: 0, finishers: new Set(), create: 0, players: new Set() }.get(day);
for (const r of byVisitor) {
  const d = row(String(r.day).slice(0, 10));
  const n = Number(r.n);
  if (r.event === 'view') { d.view += n; d.visitors.add(r.visitor); }
  if (r.event === 'view' && r.returning === '1') d.back.add(r.visitor);
  if (r.event === 'board') { d.boards += Number(r.boards); d.finishers.add(r.visitor); }
  if (r.event === 'create') d.create += n;
  if (r.event === 'join') d.players.add(r.visitor);
}

const lines = [`## Visitors, last ${days} days (UTC)`, ''];
lines.push('| day | page views | visitors | returning | finished a board | boards | tables created | players at a table |', '|---|--:|--:|--:|--:|--:|--:|--:|');
const total = { view: 0, create: 0 };
for (const [day, d] of [...perDay].sort(([a], [b]) => b.localeCompare(a))) {
  lines.push(`| ${day} | ${d.view} | ${d.visitors.size} | ${d.back.size} | ${d.finishers.size} | ${d.boards} | ${d.create} | ${d.players.size} |`);
  total.view += d.view; total.create += d.create;
}
if (!perDay.size) lines.push('| (nothing yet) | | | | | | | |');
lines.push("", `In all: ${total.view} page views, ${total.create} tables created. Visitors are counted per day, so a`,
  'person who comes back tomorrow counts again. Returning: opened the site on an earlier day.',
  'Finished a board: with Share finished boards on. Table boards are not in it. Test devices are in none.', '');
lines.push('### Tables created, by game', '', '| game | tables |', '|---|--:|',
  ...(games.length ? games.map((r) => `| ${r.game || '(not recorded)'} | ${r.n} |`) : ['| (nothing yet) | |']), '');
lines.push('### Shared boards refused', '',
  'Boards the Worker would not store. A current app version here means a release whose boards are being lost.', '',
  '| reason | game | app | boards |', '|---|---|---|--:|',
  ...(refused.length ? refused.map((r) => `| ${r.reason} | ${r.game} | ${r.app} | ${r.n} |`) : ['| (none) | | | |']), '');
lines.push('### Countries (page views)', '', '| country | views |', '|---|--:|',
  ...countries.map((r) => `| ${r.country || '?'} | ${r.n} |`), '');
lines.push('### Came from', '', '| site | views |', '|---|--:|',
  ...(referrers.length ? referrers.map((r) => `| ${r.referrer} | ${r.n} |`) : ['| (no outside links yet) | |']), '');
console.log(lines.join('\n'));
