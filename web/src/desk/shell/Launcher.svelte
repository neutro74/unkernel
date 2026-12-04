<script lang="ts">
  // The Start menu: search first (type straight away), the pinned apps, every app A to Z a click away, and you
  // and the power button at the foot. Arrow keys and Enter work from the search box; right-click an app to keep
  // it in the taskbar.
  import { Search, Settings, Power, ShoppingBag, X, ChevronRight, ChevronLeft } from '@lucide/svelte';
  import { fly } from 'svelte/transition';
  import { pop, autofocus } from './motion.ts';
  import { tip } from './tooltip.js';
  import { act, closePopovers, openMenu, shell } from './state.svelte.ts';
  import { type App } from '../apps.ts';
  import { prefs } from '../prefs.svelte.ts';
  import { glyphSvg } from './icons.ts';
  import * as L from 'lucide';

  const COLS = 6;
  const PINNED = 18;
  // The Start menu's first apps, in this order when installed; the rest follow by name.
  const FIRST = ['chromium', 'firefox-esr', 'firefox', 'thunar', 'foot', 'veil-store', 'veil-settings', 'org.xfce.mousepad', 'geany', 'galculator', 'org.gnome.Evince', 'mpv', 'org.xfce.ristretto', 'com.github.maoschanz.drawing', 'abiword', 'org.gnumeric.gnumeric', 'xfce4-taskmanager', 'xarchiver'];
  // Helpers stay out of the lists (search still finds them).
  const HIDDEN = new Set(['footclient', 'foot-server', 'thunar-bulk-rename', 'thunar-settings', 'org.xfce.mousepad-settings', 'fish', 'vim', 'htop', 'micro', 'nano']);

  let q = $state('');
  let view = $state<'home' | 'all'>('home');
  let sel = $state(0);
  let keyed = $state(false);
  let list = $state<HTMLElement>();

  const icons = $derived(new Map(shell.apps.map((a) => [a.app.id, a.icon])));
  const visible = $derived(shell.apps.map((a) => a.app).filter((a) => (!a.id.startsWith('veil-') || a.id === 'veil-store' || a.id === 'veil-settings') && !HIDDEN.has(a.id) && !a.id.startsWith('display-im')));
  const byName = $derived([...visible].sort((a, b) => a.name.localeCompare(b.name)));
  const pinned = $derived.by(() => {
    const rank = (a: App) => { const i = FIRST.indexOf(a.id); return i < 0 ? 1e3 : i; };
    return [...visible].filter((a) => !a.terminal).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name)).slice(0, PINNED);
  });
  const searching = $derived(!!q.trim());
  const found = $derived(searching ? act.search(q.trim()) : []);
  /** What the keys move through, in order. */
  const shown = $derived(searching ? found : view === 'home' ? pinned : byName);
  // A letter's heading before the first app that starts with it (All apps).
  const letter = (a: App) => { const c = a.name[0]?.toUpperCase() ?? '#'; return /[A-Z]/.test(c) ? c : '#'; };
  const extra = $derived(searching ? 1 : 0);
  const step = $derived(!searching && view === 'home' ? COLS : 1);

  $effect(() => {
    q;
    view;
    sel = 0;
  });
  $effect(() => {
    if (!keyed || !list) return;
    list.querySelector<HTMLElement>(`[data-i="${sel}"]`)?.scrollIntoView({ block: 'nearest' });
  });

  function open(a: App) {
    act.start(a);
    closePopovers();
  }
  function store() {
    act.openStore(q.trim());
    closePopovers();
  }
  function key(e: KeyboardEvent) {
    const n = shown.length + extra;
    let s = sel;
    if (e.key === 'ArrowDown') s = Math.min(n - 1, sel + step);
    else if (e.key === 'ArrowUp') s = Math.max(0, sel - step);
    else if (e.key === 'ArrowRight' && step > 1) s = Math.min(n - 1, sel + 1);
    else if (e.key === 'ArrowLeft' && step > 1) s = Math.max(0, sel - 1);
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (sel < shown.length) open(shown[sel]!);
      else if (searching) store();
      return;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (q) q = '';
      else if (view === 'all') view = 'home';
      else {
        closePopovers();
        act.refocus();
      }
      return;
    } else return;
    e.preventDefault();
    keyed = true;
    sel = s;
  }
  function appMenu(a: App, ev: MouseEvent) {
    ev.preventDefault();
    const on = shell.pins.includes(a.id);
    const s = (n: L.IconNode) => glyphSvg(n, 16);
    openMenu({
      x: ev.clientX,
      y: ev.clientY,
      items: [
        { label: 'Open', icon: s(L.ExternalLink), action: () => open(a) },
        { label: on ? 'Unpin from taskbar' : 'Pin to taskbar', icon: s(on ? L.PinOff : L.Pin), action: () => act.pin(a.id, !on) },
      ],
    });
  }
  function power(ev: MouseEvent) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const s = (n: L.IconNode) => glyphSvg(n, 16);
    openMenu({
      x: r.left + r.width / 2,
      y: r.top - 6,
      above: true,
      items: [
        { label: 'Restart', icon: s(L.RotateCcw), action: () => act.power('restart') },
        { label: 'Shut down', icon: s(L.Power), danger: true, action: () => act.power('shutdown') },
      ],
    });
  }
  function settings() {
    closePopovers();
    shell.settingsPage = 'home';
    shell.sheet = 'settings';
  }
  const slide = (n: Element, dir: number) => fly(n, { x: 40 * dir, duration: prefs.reduceMotion ? 0 : 260, opacity: 0 });
</script>

<div class="pop start" class:left={prefs.taskbar === 'left'} transition:pop={{ origin: prefs.taskbar === 'left' ? 'bottom left' : 'bottom', y: 24, duration: 260 }} role="dialog" aria-label="Start">
  <label class="search">
    <Search size={17} strokeWidth={1.9} />
    <input bind:value={q} use:autofocus onkeydown={key} placeholder="Search apps, settings and the Store" spellcheck="false" autocomplete="off" />
    {#if q}<button class="clr" onclick={() => (q = '')} aria-label="Clear"><X size={14} /></button>{/if}
  </label>

  <div class="body" bind:this={list} onpointermove={() => (keyed = false)}>
    {#if searching}
      <div class="pane">
        {#if found.length}
          {@const best = found[0]!}
          <h3>Best match</h3>
          <button class="best" class:sel={sel === 0} data-i={0} onclick={() => open(best)} oncontextmenu={(ev) => appMenu(best, ev)} onpointerenter={() => !keyed && (sel = 0)}>
            <img src={icons.get(best.id)} alt="" />
            <span class="txt"><b>{best.name}</b><em>{best.generic || best.comment || 'App'}</em></span>
            <span class="open">Open</span>
          </button>
          {#if found.length > 1}<h3>Apps</h3>{/if}
          {#each found.slice(1) as a, j (a.id)}
            <button class="row" class:sel={sel === j + 1} data-i={j + 1} onclick={() => open(a)} oncontextmenu={(ev) => appMenu(a, ev)} onpointerenter={() => !keyed && (sel = j + 1)}>
              <img src={icons.get(a.id)} alt="" />
              <span class="txt"><b>{a.name}</b>{#if a.generic || a.comment}<em>{a.generic || a.comment}</em>{/if}</span>
            </button>
          {/each}
        {:else}
          <p class="none">No installed app matches “{q.trim()}”.</p>
        {/if}
        <h3>Store</h3>
        <button class="row" class:sel={sel === found.length} data-i={found.length} onclick={store} onpointerenter={() => !keyed && (sel = found.length)}>
          <span class="glyph"><ShoppingBag size={18} strokeWidth={1.8} /></span>
          <span class="txt"><b>Find “{q.trim()}” in the Store</b><em>Apps you don't have yet</em></span>
        </button>
      </div>
    {:else if view === 'home'}
      <div class="pane" in:slide={-1}>
        <div class="head">
          <h3>Pinned</h3>
          <button class="more" onclick={() => (view = 'all')}>All apps <ChevronRight size={14} strokeWidth={2} /></button>
        </div>
        <div class="grid">
          {#each pinned as a, i (a.id)}
            <button class="tile" class:sel={keyed && sel === i} data-i={i} onclick={() => open(a)} oncontextmenu={(ev) => appMenu(a, ev)} use:tip={a.generic || a.comment || a.name} style:--i={i}>
              <img src={icons.get(a.id)} alt="" draggable="false" />
              <span>{a.name}</span>
            </button>
          {/each}
        </div>
        {#if !pinned.length}<p class="none">Your apps show up here once VeilOS has started.</p>{/if}
      </div>
    {:else}
      <div class="pane" in:slide={1}>
        <div class="head">
          <h3>All apps</h3>
          <button class="more" onclick={() => (view = 'home')}><ChevronLeft size={14} strokeWidth={2} /> Back</button>
        </div>
        {#each byName as a, i (a.id)}
          {#if i === 0 || letter(byName[i - 1]!) !== letter(a)}<div class="letter">{letter(a)}</div>{/if}
          <button class="row" class:sel={keyed && sel === i} data-i={i} onclick={() => open(a)} oncontextmenu={(ev) => appMenu(a, ev)}>
            <img src={icons.get(a.id)} alt="" />
            <span class="txt"><b>{a.name}</b>{#if a.generic && a.generic !== a.name}<em>{a.generic}</em>{/if}</span>
          </button>
        {/each}
      </div>
    {/if}
  </div>

  <footer>
    <div class="me">
      <span class="av">{(shell.fullName || shell.user).slice(0, 1).toUpperCase()}</span>
      <span class="who"><b>{shell.fullName || shell.user}</b></span>
    </div>
    <button class="icon-btn" onclick={settings} use:tip={'Settings'}><Settings size={17} strokeWidth={1.8} /></button>
    <button class="icon-btn" data-toggle onclick={power} use:tip={'Power'}><Power size={17} strokeWidth={1.8} /></button>
  </footer>
</div>

<style>
  .start {
    position: fixed;
    left: 50%;
    bottom: 60px;
    width: min(640px, calc(100vw - 20px));
    height: min(590px, calc(100vh - 76px));
    margin-left: calc(min(640px, calc(100vw - 20px)) / -2);
    display: flex;
    flex-direction: column;
    border-radius: 12px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(40px) saturate(1.6);
    backdrop-filter: blur(40px) saturate(1.6);
    box-shadow:
      0 0 0 1px var(--line),
      var(--shadow);
    pointer-events: auto;
    overflow: hidden;
  }
  .start.left {
    left: 8px;
    margin-left: 0;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 22px 28px 8px;
    height: 38px;
    padding: 0 12px 0 14px;
    border-radius: 999px;
    background: var(--surface2);
    border: 1px solid var(--line);
    border-bottom-color: color-mix(in srgb, var(--text) 18%, transparent);
    color: var(--muted);
    transition:
      border-color var(--t),
      box-shadow var(--t);
  }
  .search:focus-within {
    border-color: var(--accent-ring);
    box-shadow: 0 0 0 3px var(--accent-soft);
  }
  .search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: none;
    color: var(--text);
    font: 14px var(--font);
  }
  .clr {
    display: grid;
    color: var(--muted);
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 8px 20px 16px;
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 8px;
    margin: 6px 0 8px;
  }
  h3 {
    margin: 14px 8px 8px;
    font-size: 13px;
    font-weight: 600;
  }
  .head h3 {
    margin: 0;
  }
  .more {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 26px;
    padding: 0 10px;
    border-radius: 6px;
    background: var(--surface2);
    border: 1px solid var(--line);
    font-size: 12px;
    transition: background var(--t-fast);
  }
  .more:hover {
    background: var(--raised);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(6, minmax(0, 1fr));
    gap: 2px;
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    padding: 14px 2px 10px;
    border-radius: 8px;
    animation: tile-in var(--t-slow) var(--glide) both;
    animation-delay: calc(var(--i) * 14ms);
    transition: background var(--t-fast);
  }
  @keyframes tile-in {
    from {
      opacity: 0;
      transform: translateY(10px);
    }
  }
  .tile:hover,
  .tile.sel {
    background: var(--hover);
  }
  .tile img {
    width: 36px;
    height: 36px;
    object-fit: contain;
    transition: transform var(--t) var(--spring);
  }
  .tile:active img {
    transform: scale(0.86);
  }
  .tile span {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 12px;
  }
  .letter {
    margin: 10px 8px 2px;
    padding: 0 6px;
    font-size: 12px;
    font-weight: 600;
    color: var(--accent);
  }
  .row,
  .best {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 7px 10px;
    border-radius: 8px;
    text-align: left;
    transition: background var(--t-fast);
  }
  .row:hover,
  .row.sel,
  .best:hover,
  .best.sel {
    background: var(--hover);
  }
  .row img,
  .glyph {
    width: 30px;
    height: 30px;
    flex: none;
    object-fit: contain;
  }
  .glyph {
    display: grid;
    place-items: center;
    border-radius: 8px;
    background: var(--surface2);
    color: var(--muted);
  }
  .best {
    padding: 12px 14px;
    background: var(--surface2);
    border: 1px solid var(--line);
  }
  .best img {
    width: 44px;
    height: 44px;
  }
  .best .txt {
    flex: 1;
  }
  .best b {
    font-size: 15px;
  }
  .open {
    padding: 5px 14px;
    border-radius: 6px;
    background: var(--accent);
    color: var(--onAccent);
    font-size: 12px;
    font-weight: 550;
  }
  .txt {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .txt b {
    font-weight: 500;
  }
  .txt em {
    font-style: normal;
    font-size: 12px;
    color: var(--muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none {
    margin: 24px 8px;
    color: var(--muted);
  }
  footer {
    display: flex;
    align-items: center;
    gap: 4px;
    height: 60px;
    flex: none;
    padding: 0 40px;
    border-top: 1px solid var(--line);
    background: color-mix(in srgb, var(--bg) 35%, transparent);
  }
  .me {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .av {
    display: grid;
    place-items: center;
    width: 30px;
    height: 30px;
    border-radius: 50%;
    background: var(--accent-soft);
    color: var(--accent);
    font-weight: 650;
  }
  .who b {
    font-weight: 500;
  }
</style>
