// Whether this browser opened the site on an earlier day, for the visit count
// (server/cf/src/visits.ts). The browser keeps the first day it came and sends
// only yes or no: no id, and nothing that tells one returning player from another.

const KEY = 'shb-first-day';

export function returning(storage: () => Storage | null, now = new Date()): boolean {
  const today = now.toISOString().slice(0, 10);
  try {
    const kept = storage();
    const first = kept?.getItem(KEY);
    if (first) return first < today;
    kept?.setItem(KEY, today);
  } catch {
    // Storage blocked or full: counted as new.
  }
  return false;
}
