// Visitor counts, with Workers Analytics Engine (free on Workers Free: 100,000
// data points written and 10,000 queries a day). One data point per page
// load (the app's beacon to /visit), table created and socket opened to a
// table; `npm run visitors` (visitors.mjs) reads them back.
//
// No cookies and nothing that identifies a person: an address is never
// stored. Each data point carries the country Cloudflare reports, the host of
// an outside referrer, and a "visitor" mark: 16 bits of a hash of the day,
// the address and the browser. 16 bits can't lead back to an address (some
// 65,000 IPv4 addresses share each mark with any one browser), yet a few
// hundred visitors a day rarely collide, so distinct marks in a day count
// people closely. The day is part of the hash, so the same person can't be
// followed from one day to the next.

import type { Refusal } from './boards';

/** What happened: a page load, finished boards stored, a table created, a
 *  socket opened to a table. */
export type VisitEvent = 'view' | 'board' | 'create' | 'join';

/** The blobs' order, which visitors.mjs reads by position (blob1..blob8).
 *  `game` (2026-12-23) is a created table's and a refused board's; `reason`
 *  and `app` are a refused board's. Points from before then lack the three.
 *  `returning` is '1' on a page view from a browser that opened the site on an
 *  earlier day: the browser says so, and nothing says which browser. */
export const BLOBS = ['event', 'country', 'visitor', 'referrer', 'game', 'reason', 'app', 'returning'] as const;

/** The day's visitor mark: 4 hex digits of SHA-256(day | address | browser). */
export async function visitorMark(day: string, ip: string, userAgent: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${day}|${ip}|${userAgent}`);
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return [hash[0], hash[1]].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** The host of a referrer from another site, or '' (none, our own, or junk). */
export function referrerHost(referrer: string | null, ownHost: string): string {
  if (!referrer) return '';
  try {
    const host = new URL(referrer).hostname;
    return host === ownHost ? '' : host.slice(0, 100);
  } catch {
    return '';
  }
}

/** `referrer` is the page's document.referrer, which the beacon sends as its
 *  body (the site's Referrer-Policy keeps it out of the beacon's headers). */
export async function dataPoint(event: VisitEvent, req: Request,
  { referrer = '', game = '', returning = false, n = 1 }: { referrer?: string; game?: string; returning?: boolean; n?: number } = {},
  now = new Date()): Promise<AnalyticsEngineDataPoint> {
  const day = now.toISOString().slice(0, 10);
  const ip = req.headers.get('cf-connecting-ip') ?? '';
  const ua = req.headers.get('user-agent') ?? '';
  const country = (req as { cf?: { country?: unknown } }).cf?.country;
  return {
    indexes: [event],
    blobs: [
      event,
      typeof country === 'string' ? country : '',
      await visitorMark(day, ip, ua),
      referrerHost(referrer, new URL(req.url).hostname),
      game, '', '', returning ? '1' : '',
    ],
    doubles: [n],
  };
}

/** Record one event. Counting never gets in the way of the game: with no
 *  dataset bound (the tests, `wrangler dev`) or on any error, it does nothing. */
export async function recordVisit(dataset: AnalyticsEngineDataset | undefined, event: VisitEvent, req: Request,
  opts: Parameters<typeof dataPoint>[2] = {}): Promise<void> {
  if (!dataset) return;
  try {
    dataset.writeDataPoint(await dataPoint(event, req, opts));
  } catch (e) {
    console.error('visit not recorded:', e);
  }
}

/** The most points one request's refusals write: the request is anyone's, and
 *  the day's points are shared with the visit counts. */
const MAX_REFUSED_POINTS = 5;

/** Count the shared boards a request had refused, by reason, game and app
 *  version, and nothing about who sent them; and one line in Workers Logs,
 *  which needs no token to read. Like the visits, never in the way. */
export function recordRefused(dataset: AnalyticsEngineDataset | undefined, refusals: Refusal[]): void {
  if (!refusals.length) return;
  const counts = new Map<string, { r: Refusal; n: number }>();
  for (const r of refusals) {
    const key = `${r.reason}|${r.game}|${r.app}`;
    const c = counts.get(key);
    if (c) c.n++;
    else counts.set(key, { r, n: 1 });
  }
  console.warn('boards refused:', [...counts.values()].map(({ r, n }) => `${n} ${r.reason} (${r.game}, ${r.app})`).join('; '));
  if (!dataset) return;
  try {
    for (const { r, n } of [...counts.values()].slice(0, MAX_REFUSED_POINTS)) {
      dataset.writeDataPoint({ indexes: ['refused'], blobs: ['refused', '', '', '', r.game, r.reason, r.app, ''], doubles: [n] });
    }
  } catch (e) {
    console.error('refused boards not counted:', e);
  }
}
