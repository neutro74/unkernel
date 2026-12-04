<script lang="ts">
  // The taskbar: one bar along the bottom. Start, search and the apps (kept ones first, then whatever else is
  // open, a bar under each that runs) in the middle or on the left; the status icons and the clock on the right,
  // and the sliver past them shows the desktop. It slides away under a full-screen window.
  import { Ghost, Search, PanelsTopLeft, Wifi, WifiOff, Download, Volume2, BellOff } from '@lucide/svelte';
  import { scale } from 'svelte/transition';
  import { tip } from './tooltip.js';
  import { act, shell, type DockItem } from './state.svelte.ts';
  import { prefs } from '../prefs.svelte.ts';

  const els: Record<string, HTMLElement> = {};
  act.entryRect = (key) => els[key]?.getBoundingClientRect() ?? null;

  const time = $derived.by(() => {
    shell.clock;
    const d = new Date();
    const t = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(prefs.clock24 === null ? {} : { hourCycle: prefs.clock24 ? 'h23' : 'h12' }) });
    return { t, d: d.toLocaleDateString(undefined, { day: 'numeric', month: 'numeric', year: 'numeric' }) };
  });

  function label(e: DockItem) {
    if (e.launching && !e.wins.length) return `Opening ${e.name}…`;
    return e.wins.length > 1 ? `${e.name} (${e.wins.length} windows)` : e.name;
  }
  function menu(e: DockItem, ev: MouseEvent) {
    ev.preventDefault();
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    act.entryMenu(e.key, r.left + r.width / 2, r.top - 8);
  }
  function aux(e: DockItem, ev: MouseEvent) {
    if (ev.button === 1 && e.app) act.start(e.app);
  }
  const toggle = (k: 'launcher' | 'quick' | 'calendar') => {
    const on = !shell[k];
    shell.launcher = shell.quick = shell.calendar = false;
    shell.menu = null;
    shell[k] = on;
    if (!on) act.refocus();
  };
  const appear = (n: Element) => scale(n, { start: 0.6, duration: prefs.reduceMotion ? 0 : 220 });
</script>

<!-- The taskbar never takes the keyboard from the window being typed in. -->
<div class="bar" class:hidden={shell.hidden || shell.booting} class:left={prefs.taskbar === 'left'} onmousedown={(e) => e.preventDefault()} role="toolbar" tabindex="-1">
  <div class="main">
    <button class="item start" class:on={shell.launcher} data-toggle onclick={() => toggle('launcher')} use:tip={{ label: 'Start', keys: 'Alt' }}>
      <Ghost size={22} strokeWidth={1.8} />
    </button>
    <button class="item" data-toggle onclick={() => toggle('launcher')} use:tip={'Search'}>
      <Search size={19} strokeWidth={1.9} />
    </button>
    {#each shell.dock as e (e.key)}
      <button
        class="item app"
        class:running={e.wins.length > 0}
        class:active={e.active}
        class:launching={e.launching && !e.wins.length}
        bind:this={els[e.key]}
        onclick={() => act.activate(e.key)}
        onauxclick={(ev) => aux(e, ev)}
        oncontextmenu={(ev) => menu(e, ev)}
        use:tip={label(e)}
        transition:appear
      >
        <img src={e.icon} alt="" draggable="false" />
        <span class="run" class:many={e.wins.length > 1}></span>
      </button>
    {/each}
  </div>

  <div class="tray">
    {#if shell.host}
      <button class="item small" onclick={() => act.host('shards')} use:tip={{ label: 'Back to Veil', keys: 'Alt `' }}>
        <PanelsTopLeft size={17} strokeWidth={1.8} />
      </button>
    {/if}
    <button class="item status" class:on={shell.quick} data-toggle onclick={() => toggle('quick')} use:tip={'Quick settings'}>
      {#if shell.updates}<span class="badge"><Download size={15} strokeWidth={2} /></span>{/if}
      {#if prefs.quiet}<BellOff size={15} strokeWidth={2} />{/if}
      {#if shell.online}<Wifi size={16} strokeWidth={2} />{:else}<WifiOff size={16} strokeWidth={2} />{/if}
      <Volume2 size={16} strokeWidth={2} />
    </button>
    <button class="item clock" class:on={shell.calendar} data-toggle onclick={() => toggle('calendar')} use:tip={new Date(shell.clock).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}>
      <span class="t">{time.t}</span>
      {#if prefs.clockDate}<span class="d">{time.d}</span>{/if}
    </button>
    <button class="peek" onclick={() => act.showDesktop()} use:tip={{ label: 'Show desktop', keys: 'Alt D' }} aria-label="Show desktop"></button>
  </div>
</div>

<style>
  .bar {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    height: 52px;
    display: flex;
    align-items: center;
    background: var(--glass);
    -webkit-backdrop-filter: blur(32px) saturate(1.6);
    backdrop-filter: blur(32px) saturate(1.6);
    box-shadow: 0 -1px 0 var(--line);
    pointer-events: auto;
    transition:
      transform var(--t-slow) var(--glide),
      opacity var(--t) var(--ease);
  }
  .bar.hidden {
    transform: translateY(100%);
    opacity: 0;
    pointer-events: none;
  }
  .bar.hidden * {
    pointer-events: none !important;
  }
  .main {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 3px;
    max-width: calc(100vw - 360px);
    overflow-x: auto;
    scrollbar-width: none;
    transition:
      left var(--t-slow) var(--glide),
      transform var(--t-slow) var(--glide);
  }
  .left .main {
    left: 8px;
    transform: none;
  }
  .item {
    position: relative;
    display: grid;
    place-items: center;
    flex: none;
    height: 42px;
    min-width: 42px;
    padding: 0 8px;
    border-radius: 8px;
    color: var(--text);
    transition: background var(--t-fast) var(--ease);
  }
  .item:hover {
    background: var(--hover);
  }
  .item.on {
    background: var(--press);
  }
  .item > :global(*) {
    transition: transform var(--t) var(--spring);
  }
  .item:active > :global(*) {
    transform: scale(0.86);
  }
  .start {
    width: 44px;
  }
  .start :global(svg) {
    filter: drop-shadow(0 0 6px color-mix(in srgb, var(--text) 25%, transparent));
  }
  .app {
    width: 44px;
    padding: 0;
  }
  .app.active {
    background: var(--hover);
    box-shadow: inset 0 0 0 1px var(--line);
  }
  .app img {
    width: 28px;
    height: 28px;
    object-fit: contain;
    pointer-events: none;
  }
  .app:hover img {
    transform: translateY(-1px);
  }
  .app.launching img {
    animation: launching 0.9s var(--ease) infinite;
  }
  @keyframes launching {
    50% {
      transform: translateY(-4px);
    }
  }
  .run {
    position: absolute;
    bottom: 2px;
    left: 50%;
    width: 6px;
    height: 3px;
    margin-left: -3px;
    border-radius: 2px;
    background: var(--muted);
    opacity: 0;
    transform: scaleX(0.3);
    transition:
      width var(--t) var(--spring),
      margin var(--t) var(--spring),
      opacity var(--t-fast),
      transform var(--t) var(--spring),
      background var(--t-fast);
  }
  .running .run {
    opacity: 1;
    transform: none;
  }
  .active .run {
    width: 16px;
    margin-left: -8px;
    background: var(--accent);
  }
  .run.many::after {
    content: '';
    position: absolute;
    left: calc(100% + 2px);
    width: 3px;
    height: 3px;
    border-radius: 2px;
    background: inherit;
  }
  .tray {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 2px;
    height: 100%;
  }
  .small {
    color: var(--muted);
  }
  .status {
    display: flex;
    gap: 9px;
    padding: 0 11px;
  }
  .badge {
    display: grid;
    color: var(--accent);
  }
  .clock {
    display: flex;
    flex-direction: column;
    align-items: flex-end;
    justify-content: center;
    gap: 1px;
    padding: 0 10px;
    font-size: 12px;
    line-height: 1.25;
    font-variant-numeric: tabular-nums;
  }
  .clock .t {
    font-weight: 550;
  }
  .clock .d {
    color: var(--muted);
  }
  .peek {
    align-self: stretch;
    width: 10px;
    margin-left: 4px;
    border-left: 1px solid var(--line);
    transition: background var(--t-fast);
  }
  .peek:hover {
    background: var(--hover);
  }
</style>
