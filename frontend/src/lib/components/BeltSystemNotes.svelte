<!-- The Belt robots' bidding system, to study: a few principles, then what each
     call means in common auctions. The tables are read from the system itself
     (beltCallMeanings), so they always say what the robots and the bid pad mean. -->
<script lang="ts">
  import { AuctionState } from '../engine/auction';
  import { BELT } from '../engine/rulesets';
  import { beltCallMeanings } from '../engine/beltBidding';
  import { STRAIN_SYMBOLS, bidIndex, parseBid } from '../engine/card';

  const SITUATIONS: { title: string; calls: string[]; note?: string }[] = [
    { title: 'Opening', calls: [] },
    { title: 'Partner opened 1♥', calls: ['1H', 'Pass'] },
    { title: 'Partner opened 1♣ or 1♦', calls: ['1C', 'Pass'] },
    { title: 'Partner opened 1NT', calls: ['1NT', 'Pass'], note: 'Too weak to bid? Pass, and redouble their double when you expect to make it.' },
    { title: 'Partner opened 2♣', calls: ['2C', 'Pass'] },
    { title: 'They opened 1♥', calls: ['1H'] },
    { title: 'Last seat: buy it or belt it', calls: ['1H', 'Pass', 'Pass'] },
    { title: 'Your 1♥ was doubled', calls: ['1H', 'Pass', 'Pass', 'X'], note: 'Otherwise pass: the double stands.' },
  ];

  const show = (call: string): string => {
    const bid = parseBid(call);
    return bid ? `${bid[0]}${STRAIN_SYMBOLS[bid[1]]}` : call;
  };

  // Doubles first, then the bids from the cheapest up.
  const order = (call: string): number => {
    const bid = parseBid(call);
    return bid ? bidIndex(bid[0], bid[1]) : call === 'X' ? -2 : -1;
  };

  const tables = SITUATIONS.map((s) => {
    const a = new AuctionState('North', 'None', BELT);
    for (const c of s.calls) a.applyCall(a.currentPlayer(), c);
    return { ...s, rows: [...beltCallMeanings(a)].sort(([x], [y]) => order(x) - order(y)).map(([call, text]) => [show(call), text]) };
  });
  const auctionText = (calls: string[]) => (calls.length ? calls.map((c) => (c === 'Pass' ? 'P' : show(c))).join(' ') + ' ?' : 'First to bid');
</script>

<p>The robots bid Buy it or belt it with a system of their own, built for scoring where every contract is doubled. The bid pad shows the same meanings.</p>

<div class="section-title">Belt points</div>
<div class="notice info">
  <div class="points"><span>A <b>5</b></span><span>K <b>3</b></span><span>Q <b>1½</b></span><span>J <b>1</b></span><span>10 <b>½</b></span></div>
  With a fit, add 2 for each trump past 8, and 1, 2 or 3 for a doubleton, singleton or void. About 3 points make a trick.
</div>

<div class="section-title">Game is low</div>
<ul class="rule-list">
  <li>Doubled, 2♥, 2♠ and 2NT are game, and so are 3♣ and 3♦.</li>
  <li>Redoubled, 1♥, 1♠ and 1NT are game.</li>
  <li>So the robots stop low, raise 1♥ to 2♥ as game, and redouble when they expect to make it.</li>
</ul>

<div class="section-title">Competing and doubles</div>
<ul class="rule-list">
  <li>With a fit, outbid the other side unless that looks more than 2 down (3 when not vulnerable).</li>
  <li>A double you could have passed is for takeout.</li>
  <li>The forced double says only that there was no suit to buy.</li>
</ul>

{#each tables as t}
  <div class="section-title">{t.title}</div>
  <p class="caption">{auctionText(t.calls)}</p>
  <table class="calls">
    <tbody>
      {#each t.rows as [call, text]}
        <tr><td class="call">{call}</td><td>{text}</td></tr>
      {/each}
    </tbody>
  </table>
  {#if t.note}<p class="caption">{t.note}</p>{/if}
{/each}

<style>
  .points { display: flex; gap: 14px; margin-bottom: 6px; font-size: 15px; }
  .rule-list { margin: 6px 0 10px; padding-left: 22px; display: grid; gap: 4px; }
  .calls { width: 100%; border-collapse: collapse; margin: 2px 0 12px; font-size: 14px; }
  .calls td { padding: 4px 6px; border-bottom: 1px solid var(--line-2); vertical-align: top; }
  .calls td.call { width: 3.2em; font-weight: 700; white-space: nowrap; }
</style>
