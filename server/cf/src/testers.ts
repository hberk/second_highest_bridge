// The owner's test devices, left out of the visit counts and shared boards.
// A device becomes one by opening the site once with the secret TEST_CODE (a
// Worker secret, never in this public repository) in the link; POST /test
// checks it and answers with a cookie that the browser then sends with every
// request to the site. The cookie is a hash of the code, checked every time,
// so changing the secret turns every old device back into a player.

export const TEST_COOKIE = 'shb_test';

/** 400 days, the longest a browser keeps a cookie; each page view renews it. */
const MAX_AGE = 400 * 24 * 60 * 60;

async function markOf(code: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${TEST_COOKIE}|${code}`));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Readable by the page, which shows "Test mode" while it has the cookie.
const cookie = (value: string, maxAge: number) =>
  `${TEST_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; Secure; SameSite=Lax`;

const sent = (req: Request): string | null =>
  new RegExp(`(?:^|;)\\s*${TEST_COOKIE}=([^;]*)`).exec(req.headers.get('cookie') ?? '')?.[1] ?? null;

/** Whether the request is from a test device, and the Set-Cookie to answer
 *  with: a renewal for a good cookie, a removal for one that no longer is. */
export async function tester(req: Request, code: string | undefined): Promise<{ test: boolean; setCookie: string | null }> {
  const value = sent(req);
  if (value === null) return { test: false, setCookie: null };
  const test = !!code && value === await markOf(code);
  return { test, setCookie: test ? cookie(value, MAX_AGE) : cookie('', 0) };
}

/** The Set-Cookie that makes a device a test device, or null for a wrong code. */
export async function enrol(given: string, code: string | undefined): Promise<string | null> {
  if (!code) return null;
  const mark = await markOf(code);
  return await markOf(given) === mark ? cookie(mark, MAX_AGE) : null;
}
