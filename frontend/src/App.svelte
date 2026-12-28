<script lang="ts">
  import { tick, untrack } from 'svelte';
  import { Game, type HistoryRecord } from './lib/game.svelte';
  import { BELT, SECOND_HIGHEST, type Ruleset } from './lib/engine/rulesets';
  import { dealsState, loadDeals, prefetchDeals } from './lib/dealLibraries.svelte';
  import { settings } from './lib/settings.svelte';
  import HomeView from './lib/views/HomeView.svelte';
  import TableView from './lib/views/TableView.svelte';
  import DeskHeader from './lib/components/DeskHeader.svelte';
  import { viewport } from './lib/viewport.svelte';
  import TopBar from './lib/components/TopBar.svelte';
  import TabStrip from './lib/components/TabStrip.svelte';
  import Sheet from './lib/components/Sheet.svelte';
  import SettingsPanel from './lib/components/SettingsPanel.svelte';
  import { RemoteTable } from './lib/table/remote.svelte';
  import { TABLE_ID_RE, restingAt } from './lib/table/protocol';
  import { shareBoard } from './lib/share';
  import { playedShare, suitShare, trainingShare } from './lib/shareRecord';
  import { early } from './lib/dd/early.svelte';
  import type { Trainer } from './lib/trainer.svelte';
  import type { SuitTrainer } from './lib/suitTrainer.svelte';
  import { prefetchViews, views, wantView, type ViewName } from './lib/lazyViews.svelte';

  type Screen = 'home' | 'table' | 'training' | 'challenge' | 'history' | 'howto' | 'remote';
  const SCREENS: Screen[] = ['home', 'table', 'training', 'challenge', 'history', 'howto'];
  const TITLES: Record<string, string> = {
    challenge: 'Challenge the robots', history: 'Hand history', howto: 'How to play',
  };
  /** The visitor count on Cloudflare (server/cf/src/visits.ts): one beacon
   *  per page load, with where the visitor came from. No cookies, and nothing
   *  is sent during play. `npm run site` sets VITE_VISITS; local dev and the
   *  tests never send it. */
  if (import.meta.env.VITE_VISITS === '1') {
    try { navigator.sendBeacon('/visit', document.referrer); } catch { /* never in the way */ }
  }

  const game = new Game(undefined, undefined, undefined, settings.game);
  /** Bidding training, one a game, each built when its game's Training first
   *  opens, once its deals are loaded (REQUIREMENTS E2): each has its own
   *  deals and log. Suit play likewise, one for second highest (Second
   *  highest, belted's too: the trick rule is the same, and the auction plays
   *  no part) and Buy it or belt it's own puzzles (the highest card wins). */
  let trainers = $state.raw<Partial<Record<Ruleset, Trainer>>>({});
  let suits = $state.raw<Partial<Record<Ruleset, SuitTrainer>>>({});
  const suitGame = (g: Ruleset): Ruleset => (g === BELT ? BELT : SECOND_HIGHEST);
  function openTraining(g: Ruleset): void {
    const sg = suitGame(g);
    if (!suits[sg]) {
      import('./lib/suitTrainer.svelte').then(({ SuitTrainer }) => {
        if (suits[sg]) return;
        const s = new SuitTrainer(undefined, undefined, sg);
        if (SHARING) {
          s.onFinish = (play) => {
            if (settings.shareResults) shareBoard(shareStorage, suitShare(play.puzzle.id, play.west, play.tricks, play.kept, s.ruleset));
          };
        }
        suits = { ...suits, [sg]: s };
      }, () => { /* asked again when Training next opens */ });
    }
    if (trainers[g]) return;
    Promise.all([import('./lib/trainer.svelte'), loadDeals('training', g)]).then(([{ Trainer }]) => {
      if (trainers[g]) return;
      const t = new Trainer(undefined, undefined, g);
      if (SHARING) {
        t.onRecap = (recap, board) => {
          if (settings.shareResults) {
            shareBoard(shareStorage, trainingShare(board.dealId, board.boardNum, board.calls,
              { score: recap.score, par: recap.par.score, robotScore: recap.robotScore }, t.ruleset));
          }
        };
      }
      trainers = { ...trainers, [g]: t };
    }, () => { /* the Training screen says so, with Try again */ });
  }

  /** Finished boards, shared anonymously once each is over (share.ts,
   *  docs/SHARED_BOARDS.md): only on the live site (`npm run site` sets
   *  VITE_SHARE), and only while Share results is on. Never during play. */
  const SHARING = import.meta.env.VITE_SHARE === '1';
  const shareStorage = (() => { try { return localStorage; } catch { return null; } })();
  // Tricks 1-2 of History's double dummy are solved in the background from
  // the moment a board ends (dd/early.svelte.ts), and boards left half done
  // carry on.
  early.resume(game.history);
  game.onBoardDone = (record) => early.add(record);
  if (SHARING) {
    game.onBoardDone = (record, graded) => {
      early.add(record);
      if (settings.shareResults && !record.imported) shareBoard(shareStorage, playedShare(record, graded));
    };
  }

  // The screen follows the address (#table, #history, ...), so the browser's
  // back button and the phone's back swipe move between screens. A table is
  // #/t/<id>: the link friends are sent.
  const tableFromHash = (): string | null => {
    const m = /^#\/t\/(.+)$/.exec(location.hash);
    return m && TABLE_ID_RE.test(m[1]) ? m[1] : null;
  };
  const fromHash = (): Screen => {
    if (tableFromHash()) return 'remote';
    const s = location.hash.slice(1) as Screen;
    return SCREENS.includes(s) ? s : 'home';
  };
  let screen = $state<Screen>(fromHash());
  let tableId = $state<string | null>(tableFromHash());
  let settingsOpen = $state(false);
  let creating = $state(false);
  let createError = $state<string | null>(null);

  /** The table open now; closed when you leave it. */
  let remote = $state.raw<RemoteTable | null>(null);
  $effect(() => {
    const id = screen === 'remote' ? tableId : null;
    if (!id) return;
    const t = untrack(() => new RemoteTable(id, {
      storage: (() => { try { return localStorage; } catch { return null; } })(),
      // Finished boards go into Hand history, like solo boards.
      onfinished: (record) => {
        game.importBoards([record]);
        early.add(record);
      },
    }));
    remote = t;
    return () => {
      t.dispose();
      remote = null;
    };
  });

  function viewFor(s: Screen, wide: boolean): ViewName | null {
    if (s === 'table') return wide ? 'desktop' : null;
    return s === 'home' ? null : s;
  }

  function onHash(): void {
    screen = fromHash();
    tableId = tableFromHash();
  }

  async function playWithFriends(): Promise<void> {
    if (creating) return;
    creating = true;
    createError = null;
    try {
      // The table plays the game picked on Home, for good (BT10).
      const res = await fetch(settings.game === SECOND_HIGHEST ? 'tables' : `tables?game=${settings.game}`, { method: 'POST' });
      // Cloudflare answers a spent Worker allowance with its own page, not JSON.
      const body = await res.json().catch(() => ({})) as { id?: string; error?: string };
      const resting = body.error === 'resting' || (!body.error && res.status === 429);
      if (resting) throw new Error(`The table server is resting until ${restingAt(Date.now())}. Solo play still works.`);
      if (!res.ok || !body.id) throw new Error(body.error ?? 'The table server said no.');
      location.hash = `/t/${body.id}`;
    } catch (e) {
      createError = e instanceof Error ? e.message : 'Could not reach the table server.';
    } finally {
      creating = false;
    }
  }

  function go(s: Screen): void {
    if (s === screen) return;
    screen = s;
    // A sandboxed frame may refuse history changes; the screen changes anyway.
    try {
      if (s === 'home') history.pushState(null, '', location.pathname + location.search);
      else location.hash = s;
    } catch { /* no back-button support here */ }
    window.scrollTo(0, 0);
  }

  /** Play the game picked on Home. A board of the other game is put away
   *  for a new one under the picked rules; your own board carries on. */
  function play(): void {
    if (game.ruleset !== settings.game) game.newBoard();
    go('table');
  }

  /** From a finished challenge board to the review of both boards. */
  async function review(): Promise<void> {
    go('challenge');
    await tick();
    document.getElementById('challenge-review')?.scrollIntoView();
  }

  $effect(() => {
    settings.applyDeck();
    settings.save();
  });
  // A game's Training is built when it first opens.
  $effect(() => {
    if (screen === 'training') {
      const g = settings.game;
      untrack(() => openTraining(g));
    }
  });
  // The screens past Home and the table are their own scripts (lazyViews):
  // the one showing is asked for, and once the page is up all of them, with
  // the game picked on Home's Challenge and Training deals, so opening any
  // is usually instant.
  $effect(() => {
    const s = screen;
    const wide = viewport.wide;
    untrack(() => {
      const v = viewFor(s, wide);
      if (v) wantView(v);
    });
  });
  $effect(() => {
    const g = settings.game;
    untrack(() => prefetchDeals(g));
  });
  prefetchViews();
  // The next solo board is dealt under the game picked on Home.
  $effect(() => {
    const picked = settings.game;
    untrack(() => { game.nextRuleset = picked; });
  });
  // Reacts to the setting only; switching it on mid-trick plays a card that
  // is already forced.
  $effect(() => {
    const on = settings.autoPlay;
    untrack(() => {
      game.autoPlayForced = on;
      if (on) game.resumeAutoPlay();
    });
  });
</script>

<svelte:window onpopstate={onHash} onhashchange={onHash} />

{#snippet waiting(name: ViewName)}
  <!-- A screen's script not here yet: the first visit on a slow connection. -->
  {#if views.failed[name]}
    <div class="view-wait" role="alert">
      <p class="caption">Couldn’t load this screen. Check the connection.</p>
      <button class="btn primary" onclick={() => wantView(name)}>Try again</button>
    </div>
  {:else}
    <p class="view-wait caption">Loading…</p>
  {/if}
{/snippet}

{#snippet training()}
  {@const TrainingView = views.training}
  {@const suit = suits[suitGame(settings.game)]}
  {#if TrainingView && suit}
    <TrainingView trainer={trainers[settings.game] ?? null} {suit}
      failed={dealsState('training', settings.game) === 'failed'} onretry={() => openTraining(settings.game)} />
  {:else}
    {@render waiting('training')}
  {/if}
{/snippet}

{#snippet section()}
  {#if screen === 'training'}
    {@render training()}
  {:else if screen === 'challenge'}
    {#if views.challenge}<views.challenge {game} ondealt={() => go('table')} />{:else}{@render waiting('challenge')}{/if}
  {:else if screen === 'howto'}
    {#if views.howto}<views.howto />{:else}{@render waiting('howto')}{/if}
  {:else if views.history}
    <views.history records={game.history} analysis onimport={(boards: HistoryRecord[]) => game.importBoards(boards)} />
  {:else}
    {@render waiting('history')}
  {/if}
{/snippet}

{#if screen === 'home'}
  <HomeView {game} onplay={play} ontraining={() => go('training')} onchallenge={() => go('challenge')}
    onhowto={() => go('howto')} onhistory={() => go('history')} onsettings={() => (settingsOpen = true)}
    onfriends={playWithFriends} shareNotice={SHARING && settings.shareResults && !settings.shareNoticeSeen}
    onsharenoticed={() => (settings.shareNoticeSeen = true)} />
  {#if createError}<div class="notice error rt-create-error" role="alert">{createError}</div>{/if}
{:else if screen === 'remote'}
  {#if remote && views.remote}<views.remote table={remote} onhome={() => go('home')} onsettings={() => (settingsOpen = true)} />
  {:else if remote}{@render waiting('remote')}{/if}
{:else if viewport.wide}
  <!-- A wide screen: the header with every section a tab away, and the
       desktop table with everything on screen. -->
  <div class="dk-app">
    <DeskHeader {screen} {game} onnav={go} />
    {#if screen === 'table'}
      {#if views.desktop}<views.desktop {game} onreview={review} />{:else}{@render waiting('desktop')}{/if}
    {:else}
      <main class="page dk-page">{@render section()}</main>
    {/if}
  </div>
{:else if screen === 'table'}
  <div class="tabbed-table">
    <TabStrip {screen} {game} onnav={go} />
    <div class="tabbed"><TableView {game} onsettings={() => (settingsOpen = true)} onreview={review} /></div>
  </div>
{:else if screen === 'training'}
  <div class="tabbed-table">
    <TabStrip {screen} {game} onnav={go} />
    <div class="tabbed">{@render training()}</div>
  </div>
{:else if screen !== 'howto'}
  <div class="screen">
    <TabStrip {screen} {game} onnav={go} />
    <main class="page">{@render section()}</main>
  </div>
{:else}
  <div class="screen">
    <TopBar title={TITLES[screen]} onback={() => go('home')} />
    <main class="page">{@render section()}</main>
  </div>
{/if}

<Sheet open={settingsOpen} title="Settings" onclose={() => (settingsOpen = false)}>
  <SettingsPanel {game} />
</Sheet>
