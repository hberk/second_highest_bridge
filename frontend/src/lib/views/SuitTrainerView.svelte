<!-- Suit play (Training tab): one suit in North and South, a target, and you
     play it out against defenders who hold one layout and play their best.
     When the suit is done, the card says how often your line makes the target
     against the best line's chance, which of your cards cost, the best line
     against this layout, and how the best line does on each split. -->
<script lang="ts">
  import { holdingText, rankName, type DSeat, type PSeat, type Play } from '../engine/suitCombos';
  import { LEVELS, type Level, type SuitTrainer } from '../suitTrainer.svelte';

  let { suit, history = $bindable(false) }: { suit: SuitTrainer; history?: boolean } = $props();

  const NAME: Record<PSeat, string> = { N: 'North', E: 'East', S: 'South', W: 'West' };
  const LEVEL_NAME: Record<Level, string> = { easy: 'Easy', medium: 'Medium', hard: 'Hard' };

  $effect(() => {
    if (!suit.play && !suit.loading) suit.start();
  });

  // SuitPlay changes in place: read `version` so these follow every card.
  const view = $derived.by(() => {
    void suit.version;
    const p = suit.viewing ?? suit.play;
    if (!p) return null;
    const last = p.tricks.at(-1) ?? null;
    return {
      p, north: p.north, south: p.south, trick: [...p.trick], last, turn: p.turn,
      playable: p.playable(), won: p.won, done: p.done, steps: [...p.steps],
      out: p.east | p.west, tricksPlayed: p.tricks.length,
    };
  });

  const pct = (x: number) => `${Math.round(100 * x)}%`;
  const cardsOf = (mask: number) => {
    const out: number[] = [];
    for (let r = 12; r >= 0; r--) if (mask >> r & 1) out.push(r);
    return out;
  };
  const spaced = (mask: number) => cardsOf(mask).map(rankName).join(' ');
  /** A list of cards the way people say it: "♠A, ♠K or ♠9". */
  const orList = (cs: string[]) => (cs.length < 2 ? cs.join('') : `${cs.slice(0, -1).join(', ')} or ${cs.at(-1)}`);
  const seatOf = (plays: Play[], seat: PSeat) => plays.find(([s]) => s === seat)?.[1];
  /** The history: every try, newest first, with its puzzle. */
  let missedOnly = $state(false);
  const rows = $derived.by(() => {
    if (!history) return [];
    return suit.tries.map((t, i) => ({ t, i, found: suit.puzzleOf(t) }))
      .filter((r) => r.found && (!missedOnly || r.t.kept < 1 - 1e-9)).reverse();
  });
  const head = $derived(suit.viewing ? suit.puzzleOf({ id: suit.viewing.puzzle.id, layout: 0, plays: [], kept: 0 }) : null);
  const shown = $derived(view ? (view.trick.length ? view.trick : view.last?.plays ?? []) : []);
</script>

{#snippet card(r: number, cls = '')}
  <span class="sp-card {cls}"><b>{rankName(r)}</b><i>♠</i></span>
{/snippet}

{#snippet hand(seat: DSeat, mask: number, can: number[])}
  <div class="sp-hand" role="group" aria-label="{NAME[seat]}'s spades">
    {#each cardsOf(mask) as r (r)}
      {#if can.includes(r)}
        <button class="sp-card go" aria-label="{rankName(r)} of spades from {NAME[seat]}"
          onclick={() => suit.playCard(seat, r)}><b>{rankName(r)}</b><i>♠</i></button>
      {:else}
        {@render card(r)}
      {/if}
    {/each}
    {#if !mask}<span class="sp-void">no spades left</span>{/if}
  </div>
{/snippet}

<div class="table-screen sp">
  <div class="table-body scroll">
    {#if history && !suit.viewing}
      <div class="sp-hist">
        <div class="bh-head"><b>Suit play history</b><button class="link-btn" onclick={() => (history = false)}>Back</button></div>
        <div class="bh-chips" role="group" aria-label="Show">
          <button class:on={!missedOnly} onclick={() => (missedOnly = false)}>All</button>
          <button class:on={missedOnly} onclick={() => (missedOnly = true)}>Missed the best line</button>
        </div>
        {#if !rows.length}
          <p class="bt-note bh-empty">{suit.tries.length ? 'No puzzles here.' : 'Puzzles you play show up here.'}</p>
        {/if}
        {#each rows as r (r.i)}
          {@const f = r.found!}
          {@const best = r.t.kept >= 1 - 1e-9}
          <button class="bh-row" onclick={() => suit.open(r.i)}>
            <span class="sp-hl">{LEVEL_NAME[f.puzzle.level]}<br>{f.number}</span>
            <span class="bh-c">♠ {f.puzzle.north.replace('T', '10')} <span class="dim">opp</span> {f.puzzle.south.replace('T', '10')}<small class="sp-hm">make {f.puzzle.target}</small></span>
            <span class="bh-d" class:bad={!best}>{best ? '✓' : pct(r.t.kept)}<small>{best ? 'best line' : 'of best'}</small></span>
            <span class="bh-go" aria-hidden="true">›</span>
          </button>
        {/each}
      </div>
    {:else}
    <header class="sp-head">
      {#if !head}
      <div class="sp-levels" role="group" aria-label="Level">
        {#each LEVELS as l (l)}
          <button class:on={suit.level === l} aria-pressed={suit.level === l} onclick={() => suit.setLevel(l)}>{LEVEL_NAME[l]}</button>
        {/each}
      </div>
      {/if}
      {#if head}
        <div class="bh-head sp-back"><b>{LEVEL_NAME[head.puzzle.level]} · puzzle {head.number}</b><button class="link-btn" onclick={() => suit.open(null)}>Back to history</button></div>
      {:else}
        <b class="sp-title">Suit play · puzzle {suit.number}</b>
      {/if}
      {#if !view?.done}
        <div class="sp-sub">No trump · lead from either hand</div>
        <span class="sp-goal">Make {suit.puzzle.target} {suit.puzzle.target === 1 ? 'trick' : 'tricks'}</span>
      {:else}
        <div class="sp-sub">♠ {holdingText(view.p.sol.north)} opposite {holdingText(view.p.sol.south)} · make {view.p.puzzle.target}</div>
      {/if}
    </header>

    {#if !view}
      <p class="sp-working">Working out every line…</p>
    {:else if !view.done}
      {@const p = view.p}
      <section class="sp-felt" aria-label="The suit">
        <div class="sp-north">
          <div class="sp-lbl">North · dummy</div>
          {@render hand('N', view.north, view.playable.N)}
        </div>
        <div class="sp-side w">WEST<span class="sp-q">?</span></div>
        <div class="sp-side e">EAST<span class="sp-q">?</span></div>
        <div class="sp-mid">
          {#if shown.length}
            {#each ['N', 'E', 'S', 'W'] as PSeat[] as seat (seat)}
              {@const r = seatOf(shown, seat)}
              {#if r !== undefined}
                <span class="sp-slot {seat}">
                  {#if r === null}<span class="sp-card off">–</span>{:else}{@render card(r, !view.trick.length && view.last?.winner === seat ? 'win' : '')}{/if}
                </span>
              {/if}
            {/each}
          {:else}
            <div class="sp-out">They hold {cardsOf(view.out).length}:<br><b>{spaced(view.out)}</b></div>
          {/if}
        </div>
        <div class="sp-south">
          {@render hand('S', view.south, view.playable.S)}
          <div class="sp-lbl">South · you</div>
        </div>
      </section>
      <p class="sp-prompt" aria-live="polite">
        {#if !view.trick.length && view.last}
          Trick {view.tricksPlayed}: <b>{NAME[view.last.winner]} wins</b> · your lead
        {:else if view.turn === 'lead'}
          <b>Your lead:</b> tap a card in either hand
        {:else if view.turn}
          <b>{NAME[view.turn]} to play</b> · trick {view.tricksPlayed + 1}
        {/if}
      </p>
      <p class="sp-strip"><b>The rule:</b> the second-highest card wins. A lone card wins. Two cards: the <b>lower</b> wins.</p>
      <div class="sp-tally"><span>Tricks <b>{view.won}</b> of {p.puzzle.target}</span><span>Defenders play their best</span></div>
    {:else}
      {@const p = view.p}
      {@const yours = p.yourChance}
      {@const traps = view.steps.filter((s) => s.chance < s.best - 1e-9)}
      {@const line = p.bestLine()}
      <section class="sp-box">
        <div class="sp-big">
          <span class="sp-res" class:ok={p.made}>{view.won} {view.won === 1 ? 'trick' : 'tricks'} {p.made ? '✓' : '✗'}</span>
          <span class="sp-small">West {holdingText(p.west)} · East {holdingText(p.east)}</span>
        </div>
        <div class="sp-pct">
          <div><small>Your line</small><b class:ok={yours >= p.sol.value - 1e-9} class:bad={yours < p.sol.value - 1e-9}>{pct(yours)}</b></div>
          <div><small>Best line</small><b class="ok">{pct(p.sol.value)}</b></div>
        </div>
      </section>

      <section class="sp-box">
        <div class="sp-ey">Your play</div>
        {#if !traps.length}
          <p class="sp-line">Every card kept the best chance.</p>
        {/if}
        {#each view.steps as st, i (i)}
          {@const bad = st.chance < st.best - 1e-9}
          {#if bad}
            <div class="sp-step">
              <span class="sp-m">{st.lead ? 'Led' : 'Played'} ♠{rankName(st.card)} from {NAME[st.seat]}
                {#if bad}<small>Best: {orList(st.bestCards.map(([h, r]) => `♠${rankName(r)}${st.lead && st.bestCards.some(([x]) => x !== h) ? ` (${h})` : ''}`))} ({pct(st.best)})</small>{/if}
              </span>
              <span class="sp-r" class:bad class:ok={!bad}>{bad ? `✗ ${pct(st.chance)}` : '✓'}</span>
            </div>
          {/if}
        {/each}
        {#if traps.length && view.steps.length > traps.length}
          <p class="sp-line dim">Your other {view.steps.length - traps.length} {view.steps.length - traps.length === 1 ? 'choice' : 'choices'} kept the best chance.</p>
        {/if}
      </section>

      <section class="sp-box">
        <div class="sp-ey">Best line on this layout</div>
        {#each line as t, i (i)}
          <div class="sp-trick">
            <span class="sp-n">{i + 1}</span>
            {#each t.plays as [seat, r], k (k)}
              <span class="sp-tc">{seat} {r === null ? '–' : `♠${rankName(r)}`}</span>
            {/each}
            <span class="sp-tw" class:ok={t.winner === 'N' || t.winner === 'S'}>{NAME[t.winner]}</span>
          </div>
        {/each}
        {#if line.filter((t) => t.winner === 'N' || t.winner === 'S').length < p.puzzle.target}
          <p class="sp-line dim">The best line fails on this layout.</p>
        {/if}
      </section>

      <section class="sp-box">
        <div class="sp-ey">Best line by split (long–short)</div>
        {#each p.splits() as row (row.west)}
          {@const share = row.chance ? row.made / row.chance : 0}
          <div class="sp-split">
            <span class="k">{row.west}-{row.east}</span>
            <span class="bar"><span style:width="{Math.max(3, 100 * share)}%" class:low={share < 0.5}></span></span>
            <span class="v">{pct(row.chance)} {share >= 0.999 ? '✓' : share <= 0.001 ? '✗' : `· ${pct(share)}`}</span>
          </div>
        {/each}
      </section>

      <div class="sp-btns">
        {#if suit.viewing}
          <button class="btn primary big" onclick={() => suit.open(null)}>Back to history</button>
        {:else}
          <button class="btn ghost big" onclick={() => suit.start()}>Try again</button>
          <button class="btn primary big" onclick={() => suit.next()}>Next puzzle</button>
        {/if}
      </div>
    {/if}
    {/if}
  </div>
</div>

<style>
  .sp-hist { display: flex; flex-direction: column; gap: 8px; padding: 8px 12px 16px; }
  .sp-hl { width: 3.6em; font-size: 11px; color: var(--dim); line-height: 1.25; }
  .sp-hm { display: block; font-size: 11.5px; font-weight: 500; color: var(--dim); }
  .sp-back { margin-bottom: 4px; }
  .sp-head { text-align: center; padding: 6px 12px 0; }
  .sp-levels { display: inline-flex; gap: 6px; margin-bottom: 6px; }
  .sp-levels button { background: none; border: 1px solid var(--line-2); color: var(--dim); border-radius: 14px; padding: 3px 12px; font-size: 12.5px; font-weight: 600; }
  .sp-levels button.on { border-color: var(--gold); color: var(--gold); }
  .sp-title { display: block; font-size: 17px; }
  .sp-sub { font-size: 13px; color: var(--dim); margin-top: 1px; }
  .sp-goal { display: inline-block; margin-top: 7px; background: var(--panel-2); border: 1px solid var(--gold); color: var(--gold); border-radius: 14px; padding: 3px 12px; font-size: 13px; font-weight: 700; }
  .sp-working { text-align: center; color: var(--dim); margin-top: 60px; }
  .sp-felt { margin: 10px 12px 0; background: var(--felt); border: 1px solid var(--felt-line); border-radius: 90px; height: 330px; position: relative; text-align: center; }
  .sp-lbl { font-size: 10.5px; letter-spacing: .09em; color: var(--dim); text-transform: uppercase; font-weight: 600; }
  .sp-north { position: absolute; top: 16px; left: 0; right: 0; }
  .sp-south { position: absolute; bottom: 16px; left: 0; right: 0; }
  .sp-south .sp-lbl { margin-top: 6px; }
  .sp-hand { display: flex; justify-content: center; gap: 5px; margin-top: 5px; min-height: 58px; align-items: center; }
  .sp-void { font-size: 12px; color: var(--dim); }
  .sp-card { width: 42px; height: 58px; background: var(--card); border-radius: 6px; border: 1px solid #c9c9c0; color: #101820; display: inline-flex; flex-direction: column; align-items: center; padding-top: 4px; font: inherit; }
  .sp-card b { font-size: 19px; line-height: 1.05; }
  .sp-card i { font-style: normal; font-size: 16px; }
  .sp-card.go { outline: 2.5px solid var(--gold); outline-offset: 1px; cursor: pointer; }
  .sp-card.win { outline: 2px solid var(--gold); box-shadow: 0 0 14px rgba(226,182,92,.6); }
  .sp-card.off { background: transparent; border: 1.5px dashed var(--line-2); color: var(--dim); justify-content: center; padding: 0; }
  .sp-mid .sp-card { width: 34px; height: 46px; }
  .sp-mid .sp-card b { font-size: 16px; }
  .sp-mid .sp-card i { font-size: 13px; }
  .sp-side { position: absolute; top: 128px; width: 64px; font-size: 10.5px; color: var(--dim); letter-spacing: .06em; }
  .sp-side.w { left: 8px; }
  .sp-side.e { right: 8px; }
  .sp-q { display: block; margin: 6px auto 0; width: 30px; height: 42px; border: 1.5px dashed var(--line-2); border-radius: 5px; line-height: 40px; font-size: 16px; }
  .sp-mid { position: absolute; top: 96px; left: 76px; right: 76px; height: 120px; }
  .sp-slot { position: absolute; }
  .sp-slot.N { top: 0; left: 50%; transform: translateX(-50%); }
  .sp-slot.S { top: 74px; left: 50%; transform: translateX(-50%); }
  .sp-slot.W { top: 37px; left: 4px; }
  .sp-slot.E { top: 37px; right: 4px; }
  .sp-out { font-size: 12.5px; color: var(--dim); margin-top: 36px; line-height: 1.5; }
  .sp-out b { color: var(--text); font-weight: 600; letter-spacing: .04em; }
  .sp-prompt { margin: 12px 14px 0; text-align: center; font-size: 14px; }
  .sp-prompt b { color: var(--gold); }
  .sp-strip { margin: 10px 14px 0; font-size: 12.5px; color: var(--dim); background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 8px 11px; line-height: 1.45; }
  .sp-strip b { color: var(--text); }
  .sp-tally { display: flex; justify-content: space-between; margin: 10px 16px 0; font-size: 12.5px; color: var(--dim); }
  .sp-tally b { color: var(--text); }
  .sp-box { margin: 9px 12px 0; background: var(--panel); border: 1px solid var(--line); border-radius: 14px; padding: 10px 12px; }
  .sp-big { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
  .sp-res { font-size: 21px; font-weight: 800; color: var(--warn); }
  .sp-res.ok, .ok { color: var(--good); }
  .bad { color: var(--warn); }
  .sp-small { font-size: 12.5px; color: var(--dim); text-align: right; }
  .sp-pct { display: flex; gap: 10px; margin-top: 8px; }
  .sp-pct div { flex: 1; background: var(--panel-2); border: 1px solid var(--line-2); border-radius: 10px; padding: 6px 8px; text-align: center; }
  .sp-pct small { display: block; font-size: 11px; color: var(--dim); }
  .sp-pct b { font-size: 20px; }
  .sp-ey { font-size: 10.5px; letter-spacing: .09em; text-transform: uppercase; font-weight: 700; color: var(--dim); margin-bottom: 6px; }
  .sp-step { display: flex; gap: 8px; align-items: flex-start; font-size: 13px; padding: 5px 0; border-top: 1px solid var(--line); }
  .sp-step:first-of-type { border-top: 0; }
  .sp-m { flex: 1; line-height: 1.35; }
  .sp-m small { display: block; color: var(--dim); font-size: 12px; }
  .sp-r { font-weight: 700; flex: none; }
  .sp-line { font-size: 12.5px; margin: 4px 0 0; }
  .sp-trick { display: flex; gap: 6px; align-items: baseline; font-size: 12.5px; padding: 3px 0; }
  .sp-n { color: var(--dim); width: 14px; }
  .sp-tc { width: 40px; color: var(--text); }
  .sp-tw { margin-left: auto; color: var(--warn); font-weight: 600; }
  .sp-tw.ok { color: var(--good); }
  .sp-split { display: flex; align-items: center; gap: 8px; font-size: 12.5px; margin: 4px 0; }
  .sp-split .k { width: 34px; color: var(--dim); }
  .sp-split .bar { flex: 1; height: 12px; background: #0c1d16; border-radius: 3px; position: relative; overflow: hidden; }
  .sp-split .bar span { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 3px; background: var(--good); }
  .sp-split .bar span.low { background: var(--warn); }
  .sp-split .v { width: 76px; text-align: right; font-weight: 600; }
  .sp-btns { display: flex; gap: 10px; margin: 12px 12px 16px; }
  .sp-btns .btn { flex: 1; }
</style>
