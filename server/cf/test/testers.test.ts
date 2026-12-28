// Test devices (src/testers.ts): only the secret code makes one.
import { describe, expect, it } from 'vitest';
import { enrol, tester } from '../src/testers';

const req = (cookie?: string) => new Request('https://x.dev/visit', { headers: cookie ? { cookie } : {} });

describe('test devices', () => {
  it('takes the secret code and nothing else', async () => {
    expect(await enrol('guess', 'the-secret')).toBeNull();
    expect(await enrol('', undefined)).toBeNull();
    expect(await enrol('the-secret', undefined)).toBeNull();
    const made = (await enrol('the-secret', 'the-secret'))!;
    expect(made).toMatch(/^shb_test=[0-9a-f]{64}; Path=\/; Max-Age=34560000; Secure; SameSite=Lax$/);
    expect(made).not.toContain('the-secret');
    const cookie = made.split(';')[0];
    expect((await tester(req(`a=1; ${cookie}`), 'the-secret')).test).toBe(true);
  });

  it('is a player with no cookie or a made-up one, and drops an old code\'s cookie', async () => {
    expect(await tester(req(), 'the-secret')).toEqual({ test: false, setCookie: null });
    expect((await tester(req('shb_test=1'), 'the-secret')).test).toBe(false);
    const old = (await enrol('old-code', 'old-code'))!.split(';')[0];
    const after = await tester(req(old), 'new-code');
    expect(after.test).toBe(false);
    expect(after.setCookie).toContain('Max-Age=0');
    expect((await tester(req(old), undefined)).test).toBe(false);
  });
});
