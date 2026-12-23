// The robots' switches by name, for the measuring bundles (../switches.mjs
// puts them there): "SAMPLED_SEARCH_CARDS=8" as the Python tools' --set.
export type SwitchValue = boolean | number | string | null;
interface Switch { get(): SwitchValue; set(v: SwitchValue): void }

const table = (): Record<string, Switch> =>
  (globalThis as { robotSwitches?: Record<string, Switch> }).robotSwitches ?? {};

/** "A=9,B=true" as pairs. Refuses a name the robots don't have, and a value of
 *  another kind than the switch holds. */
export function parseSwitches(text: string): [string, SwitchValue][] {
  return text.split(',').filter(Boolean).map((one) => {
    const at = one.indexOf('=');
    const name = one.slice(0, at);
    const now = table()[name];
    if (at < 1 || !now) throw new Error(`no switch in engine/ai.ts for ${JSON.stringify(one)}: NAME=VALUE`);
    const v = JSON.parse(one.slice(at + 1).toLowerCase()) as SwitchValue;
    const held = now.get();
    if (held !== null && v !== null && typeof v !== typeof held) {
      throw new Error(`${name} is ${JSON.stringify(held)}, so it can't be ${JSON.stringify(v)}`);
    }
    return [name, v];
  });
}

/** Set them, and return how to put them back. */
export function applySwitches(pairs: [string, SwitchValue][]): () => void {
  const before = pairs.map(([name]) => [name, table()[name].get()] as [string, SwitchValue]);
  for (const [name, v] of pairs) table()[name].set(v);
  return () => { for (const [name, v] of before) table()[name].set(v); };
}
