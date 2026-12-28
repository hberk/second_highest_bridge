// The visitor count's data point (src/visits.ts): what it stores, and what
// it never does (an address, or a mark that lasts beyond the day).
import { describe, expect, it, vi } from 'vitest';
import { BLOBS, dataPoint, recordRefused, referrerHost, visitorMark } from '../src/visits';

const req = (headers: Record<string, string>, cf?: object) =>
  Object.assign(new Request('https://bridge.second-highest.workers.dev/visit', { method: 'POST', headers }), { cf });

describe('visitor counts', () => {
  it('stores the event, country, a 4-digit day mark and an outside referrer, never the address', async () => {
    const ip = '203.0.113.7', ua = 'Mozilla/5.0 (iPhone)';
    const p = await dataPoint('view', req({ 'cf-connecting-ip': ip, 'user-agent': ua }, { country: 'NL' }),
      { referrer: 'https://www.bridgebase.com/forums/topic/1' }, new Date('2026-11-19T10:00:00Z'));
    expect(BLOBS).toEqual(['event', 'country', 'visitor', 'referrer', 'game', 'reason', 'app', 'returning']);
    expect(p.blobs!.slice(4)).toEqual(['', '', '', '']);
    expect(p.indexes).toEqual(['view']);
    expect(p.doubles).toEqual([1]);
    expect(p.blobs![0]).toBe('view');
    expect(p.blobs![1]).toBe('NL');
    expect(p.blobs![2]).toMatch(/^[0-9a-f]{4}$/);
    expect(p.blobs![3]).toBe('www.bridgebase.com');
    expect(JSON.stringify(p)).not.toContain(ip);
    expect(JSON.stringify(p)).not.toContain('iPhone');
  });

  it('gives one person one mark a day, and a new one the next day', async () => {
    const a = await visitorMark('2026-11-19', '203.0.113.7', 'ua');
    expect(await visitorMark('2026-11-19', '203.0.113.7', 'ua')).toBe(a);
    expect(await visitorMark('2026-11-20', '203.0.113.7', 'ua')).not.toBe(a);
    expect(await visitorMark('2026-11-19', '203.0.113.8', 'ua')).not.toBe(a);
  });

  it('keeps only the host of a referrer from another site', () => {
    expect(referrerHost('https://bridge.second-highest.workers.dev/#/t/x', 'bridge.second-highest.workers.dev')).toBe('');
    expect(referrerHost('', 'h')).toBe('');
    expect(referrerHost('not a url', 'h')).toBe('');
    expect(referrerHost('https://l.facebook.com/l.php?u=secret', 'h')).toBe('l.facebook.com');
  });

  it('still makes a point with no country and no headers', async () => {
    const p = await dataPoint('create', req({}));
    expect(p.blobs!.slice(0, 2)).toEqual(['create', '']);
  });

  it("records a new table's game", async () => {
    expect((await dataPoint('create', req({}), { game: 'belt' })).blobs![4]).toBe('belt');
  });

  it('marks a returning browser, and counts boards', async () => {
    const view = await dataPoint('view', req({}), { returning: true });
    expect(view.blobs![7]).toBe('1');
    expect((await dataPoint('board', req({}), { n: 3 })).doubles).toEqual([3]);
  });

  it('counts refused boards by reason, game and app, a few points a request at most, and never who sent them', () => {
    const points: AnalyticsEngineDataPoint[] = [];
    const dataset = { writeDataPoint: (p: AnalyticsEngineDataPoint) => points.push(p) } as unknown as AnalyticsEngineDataset;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    recordRefused(dataset, []);
    expect(warn).not.toHaveBeenCalled();
    const r = { reason: 'lin', game: 'belt', app: '0.1.19-alpha' };
    recordRefused(dataset, [r, r, { ...r, reason: 'robot' }]);
    expect(points).toEqual([
      { indexes: ['refused'], blobs: ['refused', '', '', '', 'belt', 'lin', '0.1.19-alpha', ''], doubles: [2] },
      { indexes: ['refused'], blobs: ['refused', '', '', '', 'belt', 'robot', '0.1.19-alpha', ''], doubles: [1] },
    ]);
    expect(warn).toHaveBeenCalledWith('boards refused:', '2 lin (belt, 0.1.19-alpha); 1 robot (belt, 0.1.19-alpha)');
    points.length = 0;
    recordRefused(dataset, Array.from({ length: 20 }, (_, i) => ({ ...r, app: String(i) })));
    expect(points).toHaveLength(5);
    warn.mockRestore();
  });
});
