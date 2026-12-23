<!-- Bidding training: bid with a robot partner against robot opponents, with
     no card play. While you bid, your hand shows its judgement points; the
     moment the auction ends the bidding box gives way to the recap, all on
     this screen: your score against par, partner's hand beside yours, the
     judgement points you held together, your calls against the robot's, and
     what each strain makes double dummy. -->
<script lang="ts">
  import { parBy, rankText } from '../components/format';
  import { STRAIN_SYMBOLS, SUIT_SYMBOLS, parseBid, type Card, type Seat, type Strain as StrainT, type Suit } from '../engine/card';
  import type { Contract } from '../engine/auction';
  import { GAME, GAME_MAJOR, SLAM } from '../engine/gib';
  import { scoreFor } from '../engine/challenge';
  import { BELT, forcedDouble } from '../engine/rulesets';
  import type { Strain as StrainId, Vulnerability } from '../engine/card';
  import { Hand } from '../engine/gib';
  import type { Trainer } from '../trainer.svelte';
  import { VUL_TEXT as VUL } from '../tableModel.svelte';
  import AuctionFelt from '../components/AuctionFelt.svelte';
  import BidPad from '../components/BidPad.svelte';
  import Fan from '../components/Fan.svelte';
  import Strain from '../components/Strain.svelte';
  import AuctionGrid from '../components/AuctionGrid.svelte';
  import Sheet from '../components/Sheet.svelte';
  import DdTricks from '../components/DdTricks.svelte';
  import { viewport } from '../viewport.svelte';

  let { trainer, history = $bindable(false) }: { trainer: Trainer; history?: boolean } = $props();

  const JP: Record<string, number> = { K: 3, Q: 3, A: 1, J: 1, '10': 1, '9': 1 };
  const ORDER: Suit[] = ['S', 'H', 'D', 'C'];
  const COLUMNS: Seat[] = ['West', 'North', 'East', 'South'];

  const auction = $derived(trainer.auction);
  /** The board on the recap: one from the history, or the one just bid. */
  const past = $derived(trainer.viewing);
  const recap = $derived(past?.recap ?? trainer.recap);
  const shownCalls = $derived(past ? past.calls ?? [] : trainer.calls);
  const shownHands = $derived(past?.hands ?? trainer.hands);
  const shownDealer = $derived(past?.dealer ?? trainer.dealer);
  const mine = $derived(new Hand(trainer.hands.South));
  /** Buy it or belt it: every contract ends doubled, and the robots' hand
   *  values are the second-highest game's, so the recap leaves them out and
   *  shows what each contract scores instead. */
  const belt = $derived(trainer.ruleset === BELT);
  /** Every contract ends doubled (Belt, and Second highest, belted): the
   *  recap shows what each contract scores instead of "Was there a game?". */
  const doubled = $derived(forcedDouble(trainer.ruleset));
  const shownVul = $derived<Vulnerability>(past?.vulnerability ?? trainer.vulnerability);
  const BELT_STRAINS: StrainId[] = ['NT', 'S', 'H', 'D', 'C'];
  /** Per strain, N/S's best doubled contract by its better declarer: the level
   *  that scores most doubled (the lowest of equals), or 1 down at the one
   *  level when nothing makes; and what it scores redoubled when it makes. */
  const beltRows = $derived.by(() => {
    if (!doubled || !recap) return [];
    return BELT_STRAINS.map((strain) => {
      const declarer: Seat = recap.dd[strain].South > recap.dd[strain].North ? 'South' : 'North';
      const tricks = recap.dd[strain][declarer];
      const at = (level: number, doubled: 'X' | 'XX') => scoreFor('N/S',
        { level, strain, side: 'N/S', tricks_needed: level + 6, doubled, vulnerability: shownVul }, tricks);
      let level = 1;
      for (let l = 2; l <= 7; l++) if (at(l, 'X') > at(level, 'X')) level = l;
      const makes = tricks >= level + 6;
      return { strain, level, declarer, tricks, makes, x: at(level, 'X'), xx: makes ? at(level, 'XX') : null };
    });
  });
  const shape = (h: Hand) => ORDER.map((s) => h.len[s]).join('-');
  let showEW = $state(false);
  /** "Reset score" asks once before it clears the tally. */
  let resetAsk = $state(false);
  /** The whole auction, call by call: the felt shows only each seat's last few. */
  let auctionOpen = $state(false);
  /** The bidding box, so the hint can open its box on the robot's call. */
  let pad = $state<ReturnType<typeof BidPad> | null>(null);
  function hint(): void {
    const h = trainer.hint();
    if (h) pad?.showHint(h);
  }

  const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
  const pct = (n: number) => `${(n / 40) * 100}%`;

  /** The auction under its seats, West first, with your calls looked at. */
  /** An auction under its seats, West first. */
  function gridOf(calls: [Seat, string][]) {
    const blanks = (COLUMNS.indexOf(shownDealer) + 4) % 4;
    return [...Array.from({ length: blanks }, () => null),
      ...calls.map(([who, call], i) => ({ who, call, i }))];
  }
  const cells = $derived(gridOf(shownCalls));
  const robotCells = $derived(recap ? gridOf(recap.robotCalls) : []);
  /** Where the two auctions part: the seat, your table's call, the robots'. */
  const parting = $derived.by(() => {
    if (!recap || recap.parting === null) return null;
    const i = recap.parting;
    const mine = shownCalls[i];
    const theirs = recap.robotCalls[i];
    return { i, who: (mine ?? theirs)![0], mine: mine?.[1] ?? null, theirs: theirs?.[1] ?? null,
      why: recap.robotAlerts[i] ?? null };
  });
  /** Your record: every board, and the latest RECENT once there are more. */
  const RECENT = 20;
  const all = $derived(recap && !past ? trainer.tally() : null);
  const recent = $derived(recap && !past && trainer.log.length - trainer.scoreFrom > RECENT ? trainer.tally(RECENT) : null);
  const checkAt = (i: number) => recap?.checks.find((c) => c.index === i) ?? null;
  const notes = $derived(recap ? recap.checks.filter((c) => c.robot !== c.call || c.misfits.length) : []);

  const verdict = $derived.by(() => {
    if (!recap) return '';
    const t = recap.judge.you + recap.judge.partner;
    if (t >= SLAM) return `slam values (${SLAM}+)`;
    if (t >= GAME) return `game in any strain (${GAME}+)`;
    if (t >= GAME_MAJOR) return `a major game, with a fit (${GAME_MAJOR}+)`;
    return `short of game (a major game needs ${GAME_MAJOR})`;
  });

  /** The history: newest first, each with its place in the log. */
  type Filter = 'all' | 'par' | 'robots';
  let filter = $state<Filter>('all');
  const rows = $derived.by(() => {
    if (!history) return [];
    return trainer.log.map((e, i) => ({ e, i, contract: trainer.contractOf(e), robots: trainer.robotScoreOf(e) }))
      .filter((r) => filter === 'all' || (filter === 'par' ? r.e.diff < 0 : r.e.score < r.robots))
      .reverse();
  });
  function openPast(i: number): void {
    trainer.open(i);
    showEW = false;
  }

  function callShort(call: string): string {
    return call === 'X' ? 'Dbl' : call === 'XX' ? 'Rdbl' : call;
  }
</script>

{#snippet callText(call: string)}
  {@const b = parseBid(call)}
  {#if b}<Strain level={b[0]} strain={b[1]} />{:else}{callShort(call)}{/if}
{/snippet}

{#snippet contractText(c: Contract | null)}
  {#if c}<Strain level={c.level} strain={c.strain} />{#if c.doubled !== 'None'}<span class="accent"> {c.doubled}</span>{/if}{:else}Passed out{/if}
{/snippet}

{#snippet handPanel(seat: Seat, title: string, cards: Card[])}
  {@const h = new Hand(cards)}
  <div class="bt-hand" aria-label="{title}'s hand">
    {#if belt}
      <div class="bt-hand-head"><span>{title}</span><b>{h.hcp} HCP</b></div>
      <div class="bt-hand-sub">{shape(h)}</div>
    {:else}
      <div class="bt-hand-head"><span>{title}</span><b>{h.judge} JP</b></div>
      <div class="bt-hand-sub">{h.hcp} HCP · {shape(h)}</div>
    {/if}
    {#each ORDER as s (s)}
      {@const cs = cards.filter((c) => c.suit === s)}
      <div class="bt-suit"><span class="bt-pip s-{s.toLowerCase()}">{SUIT_SYMBOLS[s]}</span>
        {#if cs.length}{#each cs as c (c.rank)}<span class:bt-jp={!belt && JP[c.rank]}>{rankText(c.rank)}</span>{/each}{:else}<span class="dim">—</span>{/if}
      </div>
    {/each}
  </div>
{/snippet}

<div class="table-screen bt">
  {#if history && !past}
    <!-- ── History: every board trained, newest first ──────────────────────── -->
    <div class="table-body scroll bt-recap">
      <div class="bh-head">
        <b>Bidding history</b>
        <button class="link-btn" onclick={() => (history = false)}>{trainer.recap ? 'Back' : `Back to board ${trainer.boardNum}`}</button>
      </div>
      <div class="bh-chips" role="group" aria-label="Show">
        <button class:on={filter === 'all'} onclick={() => (filter = 'all')}>All</button>
        <button class:on={filter === 'par'} onclick={() => (filter = 'par')}>Below par</button>
        <button class:on={filter === 'robots'} onclick={() => (filter = 'robots')}>Below robots</button>
      </div>
      {#if !rows.length}
        <p class="bt-note bh-empty">{trainer.log.length ? 'No boards here.' : 'Boards you bid show up here.'}</p>
      {/if}
      {#each rows as r (r.i)}
        <button class="bh-row" onclick={() => openPast(r.i)}>
          <span class="bh-n">{r.e.board_num}</span>
          <span class="bh-c">
            {#if r.contract === undefined}<span class="dim">{signed(r.e.score)}</span>
            {:else}{@render contractText(r.contract)}{#if r.contract}{" "}<span class="dim">{r.contract.declarer[0]}</span>{/if} <span class="dim">{signed(r.e.score)}</span>{/if}
          </span>
          <span class="bh-d" class:bad={r.e.diff < 0}>{signed(r.e.diff)}<small>par</small></span>
          <span class="bh-d" class:bad={r.e.score < r.robots}>{signed(r.e.score - r.robots)}<small>robots</small></span>
          <span class="bh-go" aria-hidden="true">›</span>
        </button>
      {/each}
    </div>
  {:else if !recap}
    <!-- ── Bidding ─────────────────────────────────────────────────────────── -->
    {#snippet felt()}
      <AuctionFelt vulnerability={trainer.vulnerability} calls={trainer.calls} alerts={trainer.liveAlerts} dealer={trainer.dealer}
        turn={auction.isComplete ? null : auction.currentPlayer()} />
      <section class="hand-zone bt-hand-zone">
        <div class="hand-head">
          <span class="eyebrow">Your hand</span>
          {#if belt}<span class="hand-strength"><b class="accent">{mine.hcp} HCP</b> · {shape(mine)}</span>
          {:else}<span class="hand-strength"><b class="accent">{mine.judge} JP</b> · {mine.hcp} HCP · {shape(mine)}</span>{/if}
        </div>
        <Fan cards={trainer.hands.South} size="md" label="Your hand" jp={!belt} />
        {#if doubled}<p class="bt-strip">Every contract ends doubled.</p>
        {:else}<p class="bt-strip">Judgement points: <b>K, Q = 3 · A, J, 10, 9 = 1</b>. Bids show HCP; game is judged on JP.</p>{/if}
      </section>
    {/snippet}
    {@const yourCall = !auction.isComplete && auction.currentPlayer() === 'South'}
    {#if viewport.wide}
      <!-- A wide screen: the whole auction and the bidding box down the right,
           as at the desktop table, so a long auction needs no extra click. -->
      <div class="dk-grid bt-desk">
        <div class="dk-main">
          <header class="topbar bt-top">
            <div class="topbar-center">
              <div class="topbar-title">Training · board {trainer.boardNum}</div>
            </div>
          </header>
          <div class="table-body">{@render felt()}</div>
        </div>
        <aside class="dk-side">
          <section class="dk-panel">
            <div class="dk-panel-head">
              <h2>Auction</h2>
              <span class="dk-soft">{trainer.dealer} deals · {VUL[trainer.vulnerability]}</span>
            </div>
            <AuctionGrid dealer={trainer.dealer} calls={trainer.calls} alerts={trainer.liveAlerts} />
          </section>
          {#if yourCall}
            <section class="dk-panel">
              <div class="dk-panel-head"><h2>Your call</h2><span class="dk-soft">Click a call to see what it means · <button class="link-btn" onclick={hint}>Hint</button></span></div>
              <BidPad bind:this={pad} {auction} docked oncall={(call, alert) => trainer.humanBids(call, alert)} />
            </section>
          {/if}
        </aside>
      </div>
    {:else}
      <header class="topbar bt-top">
        <span></span>
        <div class="topbar-center">
          <div class="topbar-title">Training · board {trainer.boardNum}</div>
          <div class="topbar-sub">{trainer.dealer} deals · {VUL[trainer.vulnerability]}</div>
        </div>
        <button class="icon-btn" aria-label="Show the whole auction" onclick={() => (auctionOpen = true)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h10"></path></svg>
        </button>
      </header>
      <div class="table-body">
        {@render felt()}
        {#if yourCall}
          <BidPad bind:this={pad} {auction} onhint={hint} oncall={(call, alert) => trainer.humanBids(call, alert)} />
        {/if}
      </div>
    {/if}

  {:else}
    <!-- ── Recap: the same screen, the auction over ────────────────────────── -->
    <div class="table-body scroll bt-recap">
      {#if past}
        <div class="bh-head">
          <b>Board {past.boardNum} <span class="dim">· {past.dealer} deals · {VUL[past.vulnerability]}</span></b>
          <button class="link-btn" onclick={() => trainer.open(null)}>Back to history</button>
        </div>
      {/if}
      <section class="bt-card bt-result">
        <div>
          <div class="bt-contract">
            {#if past && !past.calls}You scored {signed(recap.score)}
            {:else}{@render contractText(recap.contract)}{#if recap.contract}{" "}<span class="dim">by {recap.contract.declarer}</span>{/if}
            · {signed(recap.score)}{/if}
          </div>
          <div class="bt-sub">
            <b class="bt-par">par {#if recap.par.strain}<Strain level={recap.par.level} strain={recap.par.strain} />{recap.par.doubled === 'None' ? '' : recap.par.doubled} {parBy(recap.par, recap.dd)}{:else}pass{/if} {signed(recap.par.score)}</b>
          </div>
          <div class="bt-sub">
            Robots bid {@render contractText(recap.robotContract)} ({signed(recap.robotScore)})
          </div>
        </div>
        <div class="bt-diffs">
          <div class="bt-diff" class:zero={recap.diff >= 0}>{signed(recap.diff)}<small>vs par</small></div>
          <div class="bt-diff" class:zero={recap.score >= recap.robotScore}>{signed(recap.score - recap.robotScore)}<small>vs robots</small></div>
        </div>
      </section>

      {#if all}
        <section class="bt-card bt-tally" class:wide={recent} aria-label="Your record against par and the robots">
          <span class="eyebrow">You, per board</span>
          <span class="bt-tally-h">{all.boards} {all.boards === 1 ? 'board' : 'boards'}</span>
          {#if recent}<span class="bt-tally-h">last {recent.boards}</span>{/if}
          <span>vs par</span><b>{signed(all.vsPar)}</b>{#if recent}<b>{signed(recent.vsPar)}</b>{/if}
          <span>vs robots</span><b class="accent">{signed(all.vsRobots)}</b>{#if recent}<b class="accent">{signed(recent.vsRobots)}</b>{/if}
          <p class="bt-note bt-tally-wide">Against the robots: {all.better} better · {all.same} same · {all.worse} worse</p>
          <div class="bt-tally-wide bt-reset">
            {#if resetAsk}
              <span>Reset your score to zero?</span>
              <button class="link-btn" onclick={() => { trainer.resetScore(); resetAsk = false; }}>Reset</button>
              <button class="link-btn" onclick={() => (resetAsk = false)}>Cancel</button>
            {:else}
              <button class="link-btn" onclick={() => (resetAsk = true)}>Reset score</button>
            {/if}
          </div>
        </section>
      {:else if trainer.log.length && !past}
        <p class="bt-note">Score reset. It counts from the next board.</p>
      {/if}

      <div class="bt-hands">
        {@render handPanel('North', 'North · partner', shownHands.North)}
        {@render handPanel('South', 'South · you', shownHands.South)}
      </div>
      {#if showEW}
        <div class="bt-hands">
          {@render handPanel('West', 'West', shownHands.West)}
          {@render handPanel('East', 'East', shownHands.East)}
        </div>
      {/if}
      <div class="bt-links">
        <span>{belt ? '' : 'Underlined cards count judgement points'}</span>
        <button class="link-btn" onclick={() => (showEW = !showEW)}>{showEW ? 'Hide' : 'Show'} East–West</button>
      </div>

      {#if doubled}
      <section class="bt-card" aria-label="What each contract scores">
        <div class="eyebrow">What North–South could score</div>
        <div class="bt-belt">
          <span class="bt-head">Best</span><span class="bt-head">Tricks</span><span class="bt-head">Doubled</span><span class="bt-head">Redoubled</span>
          {#each beltRows as r (r.strain)}
            <span><Strain level={r.level} strain={r.strain} /> <span class="dim">{r.declarer[0]}</span></span>
            <span>{r.tricks}</span>
            <b class:bad={r.x < 0}>{signed(r.x)}</b>
            <span>{#if r.xx !== null}{signed(r.xx)}{:else}<span class="dim">—</span>{/if}</span>
          {/each}
        </div>
      </section>
      {:else}
      <section class="bt-card">
        <div class="eyebrow">Was there a game?</div>
        <div class="bt-meter" role="img"
          aria-label="You {recap.judge.you} plus North {recap.judge.partner} judgement points, against {GAME_MAJOR} for a major game, {GAME} for 3NT and {SLAM} for slam">
          <span class="bt-bar you" style:left="0" style:width={pct(recap.judge.you)}></span>
          <span class="bt-bar partner" style:left={pct(recap.judge.you)} style:width={pct(recap.judge.partner)}></span>
          <span class="bt-tick up" class:hit={recap.judge.you + recap.judge.partner >= GAME_MAJOR} style:left={pct(GAME_MAJOR)}><i class="left">{GAME_MAJOR} ♥♠ game</i></span>
          <span class="bt-tick down" class:hit={recap.judge.you + recap.judge.partner >= GAME} style:left={pct(GAME)}><i>{GAME} 3NT</i></span>
          <span class="bt-tick up" class:hit={recap.judge.you + recap.judge.partner >= SLAM} style:left={pct(SLAM)}><i>{SLAM} slam</i></span>
        </div>
        <p class="bt-note">
          You {recap.judge.you} + North {recap.judge.partner} = <b>{recap.judge.you + recap.judge.partner} JP</b>: {verdict}.
          Best fit: {recap.fit.length} {SUIT_SYMBOLS[recap.fit.suit]}.
          {#if recap.hcp.you - recap.judge.you >= 3}Your {recap.hcp.you} HCP are only {recap.judge.you} JP.{:else if recap.judge.you - recap.hcp.you >= 3}Your {recap.hcp.you} HCP are worth {recap.judge.you} JP.{/if}
        </p>
      </section>
      {/if}

      <section class="bt-card">
        {#if past && !past.calls}
        <p class="bt-note">Your auction wasn't saved: boards bid before this update keep only the score.</p>
        {:else}
        <div class="bt-auction-title"><span class="eyebrow">Your auction</span>
          <span>{@render contractText(recap.contract)} {signed(recap.score)}</span></div>
        <div class="bt-auction">
          {#each COLUMNS as seat (seat)}<span class="bt-head">{seat}</span>{/each}
          {#each cells as cell, k (k)}
            {#if cell === null}<span></span>
            {:else}
              {@const check = checkAt(cell.i)}
              <span class:bt-me={cell.who === 'South'} class:bt-bad={check && check.robot !== cell.call}
                class:bt-part={parting?.i === cell.i}>
                {@render callText(cell.call)}{#if check}{check.robot === cell.call ? ' ✓' : ' ✗'}{/if}
                {#if check && check.robot !== cell.call}<small class="bt-robot">robot: {@render callText(check.robot)}</small>{/if}
              </span>
            {/if}
          {/each}
        </div>
        {/if}
        {#each notes as n (n.index)}
          <p class="bt-note">
            <b>{@render callText(n.call)}</b>{#if n.meaning}{" "}showed: {n.meaning}{:else if n.call !== 'Pass'}{" "}has no agreed meaning here.{:else}.{/if}
            {#if n.misfits.length}You hold {n.misfits.join(' and ')}.{/if}
            {#if n.robot !== n.call}The robot would bid {@render callText(n.robot)}.{/if}
          </p>
        {/each}

        <div class="bt-auction-title bt-robots-title"><span class="eyebrow">Robots' auction, same deal</span>
          <span>{@render contractText(recap.robotContract)} {signed(recap.robotScore)}</span></div>
        <div class="bt-auction">
          {#each COLUMNS as seat (seat)}<span class="bt-head">{seat}</span>{/each}
          {#each robotCells as cell, k (k)}
            {#if cell === null}<span></span>
            {:else}
              <span class:bt-me={cell.who === 'South'} class:bt-part={parting?.i === cell.i}>{@render callText(cell.call)}</span>
            {/if}
          {/each}
        </div>
        {#if !past || past.calls}
        <p class="bt-note">
          {#if parting === null}The robots bid it exactly as you did.
          {:else}
            The auctions part at {parting.who === 'South' ? 'your' : `${parting.who}'s`} call:
            {#if parting.mine}{@render callText(parting.mine)}{:else}the auction over{/if} at your table,
            {#if parting.theirs}{@render callText(parting.theirs)}{:else}the auction over{/if} at the robots'.
            {#if parting.theirs && parting.why}The robots' {@render callText(parting.theirs)}: {parting.why}{/if}
          {/if}
        </p>
        {/if}
      </section>

      <section class="bt-card">
        <DdTricks tricks={recap.dd} seats={['North', 'South', 'East', 'West']} par={recap.par} contract={recap.contract} />
        <p class="bt-note">Tricks double dummy by declarer{#if recap.par.strain}; par is bold{/if}{#if recap.contract}{recap.par.strain ? ',' : ';'} your contract is boxed{/if}.</p>
      </section>

      {#if past}
        <button class="btn primary full big bt-next" onclick={() => trainer.open(null)}>Back to history</button>
      {:else}
        <button class="btn primary full big bt-next" onclick={() => { showEW = false; resetAsk = false; trainer.newBoard(); }}>Next board</button>
      {/if}
    </div>
  {/if}
</div>

<Sheet open={auctionOpen && !recap && !history && !viewport.wide} title="Auction · board {trainer.boardNum}" onclose={() => (auctionOpen = false)}>
  <p class="caption">{trainer.dealer} dealt · {VUL[trainer.vulnerability]}. Calls marked ! were alerted: tap one to read it.</p>
  <AuctionGrid dealer={trainer.dealer} calls={trainer.calls} alerts={trainer.liveAlerts} />
</Sheet>
