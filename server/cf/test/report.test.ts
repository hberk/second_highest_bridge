// The shared boards report (boards.mjs), run as the workflow runs it, with
// Cloudflare's API answered by a stub.
import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../boards.mjs', import.meta.url));

/** Runs the report; `probe` answers its question whether `ruleset` exists. */
function report(probe: { status: number; error?: string }) {
  const stub = `
    const seen = [];
    globalThis.fetch = async (url, init) => {
      const json = (status, body) => new Response(JSON.stringify(body), { status });
      if (!init?.body) return json(200, { success: true, result: [{ name: 'bridge_boards', uuid: 'u' }] });
      const { sql } = JSON.parse(init.body);
      if (/^SELECT ruleset FROM (boards|suit_plays) LIMIT 1$/.test(sql) && ${probe.status} !== 200) {
        return json(${probe.status}, { success: false, errors: [{ message: ${JSON.stringify(probe.error ?? '')} }] });
      }
      if (/ruleset/.test(sql)) console.error('ASKED', 'by game');
      return json(200, { success: true, result: [{ results: /GROUP BY/.test(sql) ? [] : [{ n: 0 }] }] });
    };`;
  return spawnSync(process.execPath, ['--import', `data:text/javascript,${encodeURIComponent(stub)}`, SCRIPT, 'all'],
    { encoding: 'utf8', env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_D1_TOKEN: 't', GITHUB_STEP_SUMMARY: '' } });
}

describe('the shared boards report', () => {
  it('splits the games when the column is there', () => {
    const r = report({ status: 200 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toContain('ASKED by game');
    expect(r.stdout).toContain('## Suit play (second highest)');
    expect(r.stdout).toContain('## Suit play (Buy it or belt it)');
    expect(r.stdout).toContain('data/belt_suit_puzzles.json ids');
  });

  it('reads a table from before Belt as all second highest', () => {
    const r = report({ status: 400, error: 'no such column: ruleset at offset 7: SQLITE_ERROR' });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).not.toContain('ASKED by game');
  });

  it('stops on any other failure rather than count Belt as second highest', () => {
    const r = report({ status: 500, error: 'internal error' });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('D1 answered 500');
  });
});
