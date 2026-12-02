// How many tables one address may create in an hour (and shared boards it may
// send): one Durable Object for the whole site, holding the last hour's counts
// in memory, as the Node server does (server.ts, `createsPerHour`). Losing
// those when it is evicted only resets the limit early.
//
// The site's daily caps (tables created, boards stored) are kept in its own
// SQLite instead, so an eviction can't reset them: they bound what anyone can
// spend of the day's free allowance, whatever addresses they come from.
import { DurableObject } from 'cloudflare:workers';

export const CREATES_PER_HOUR = 10;
const HOUR_MS = 3600_000;

export class Limiter extends DurableObject {
  private creates = new Map<string, number[]>();

  /** For /healthz: a call into a Durable Object fails once the day's
   *  Durable Object allowance is spent, which the Worker alone never sees. */
  ping(): boolean {
    return true;
  }

  /** May `key` do `count` more things this hour? Counts them if so. */
  allow(key: string, perHour = CREATES_PER_HOUR, count = 1): boolean {
    const now = Date.now();
    if (this.creates.size > 10_000) {
      for (const [k, ts] of this.creates) if (!ts.some((t) => now - t < HOUR_MS)) this.creates.delete(k);
    }
    const recent = (this.creates.get(key) ?? []).filter((t) => now - t < HOUR_MS);
    if (recent.length + count > perHour) {
      this.creates.set(key, recent);
      return false;
    }
    for (let i = 0; i < count; i++) recent.push(now);
    this.creates.set(key, recent);
    return true;
  }

  /** May the site do `count` more of `key` today (UTC), at most `cap` a day?
   *  Counts them if so. One row a key, rewritten on each allowed call. */
  allowToday(key: string, cap: number, count = 1): boolean {
    const sql = this.ctx.storage.sql;
    sql.exec('create table if not exists daily (key text primary key, day text not null, n integer not null)');
    const day = new Date().toISOString().slice(0, 10);
    const row = sql.exec('select day, n from daily where key = ?', key).toArray()[0];
    const used = row && row.day === day ? Number(row.n) : 0;
    if (used + count > cap) return false;
    sql.exec('insert or replace into daily (key, day, n) values (?, ?, ?)', key, day, used + count);
    return true;
  }
}
