// The owner's test devices (server/cf/src/testers.ts). Opening the site with
// #test=CODE sends the code to the Worker, which alone can tell whether it is
// right and answers with the `shb_test` cookie. There is no switch in the app:
// with that cookie the home screen says "Test mode", and the Worker counts
// nothing this browser sends.

const LINK = /^#test=(.+)$/;
const COOKIE = /(?:^|;)\s*shb_test=[^;]/;

export function testCode(hash: string): string | null {
  const m = LINK.exec(hash);
  if (!m) return null;
  try { return decodeURIComponent(m[1]); } catch { return m[1]; }
}

export const isTestDevice = (cookies = document.cookie): boolean => COOKIE.test(cookies);

/** Whether the Worker took the code, leaving this a test device. */
export async function enrol(code: string): Promise<boolean> {
  try {
    return (await fetch('test', { method: 'POST', body: code })).ok;
  } catch {
    return false;
  }
}

export function leaveTestMode(): void {
  document.cookie = 'shb_test=; Path=/; Max-Age=0; Secure; SameSite=Lax';
}
