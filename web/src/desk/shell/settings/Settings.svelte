<script lang="ts">
  // Settings: a sheet over the desktop, laid out as Veil's Settings (a sidebar of sections, a search that looks
  // through all of them, each section a header and groups of rows). Home is the way in for people new to it.
  import { setContext } from 'svelte';
  import { fly } from 'svelte/transition';
  import { cubicOut } from 'svelte/easing';
  import { Settings2, Search, X, Paintbrush, PanelBottom, Mouse, Clock, AppWindow, HardDrive, Info, House, ChevronRight } from '@lucide/svelte';
  import { rise, fade } from '../motion.ts';
  import { tip } from '../tooltip.js';
  import { act, shell } from '../state.svelte.ts';
  import Appearance from './Appearance.svelte';
  import Desktop from './Desktop.svelte';
  import Input from './Input.svelte';
  import DateTime from './DateTime.svelte';
  import DefaultApps from './DefaultApps.svelte';
  import Storage from './Storage.svelte';
  import About from './About.svelte';

  const filter = $state({ q: '' });
  setContext('settings-filter', filter);

  const SECTIONS = {
    appearance: ['Appearance', Paintbrush, Appearance, 'Dark or light, your accent colour, and the wallpaper.'],
    desktop: ['Taskbar & notifications', PanelBottom, Desktop, 'The taskbar, the clock and what may interrupt you.'],
    input: ['Mouse & keyboard', Mouse, Input, 'Scrolling, and the keys the desktop listens for.'],
    datetime: ['Date & time', Clock, DateTime, 'Your time zone.'],
    apps: ['Default apps', AppWindow, DefaultApps, 'Which app opens links, folders, text and pictures.'],
    storage: ['Storage', HardDrive, Storage, 'What takes up space, and tidying it up.'],
    about: ['About', Info, About, 'This computer, updates, and power.'],
  } as const;
  type Id = keyof typeof SECTIONS | 'home';
  // Each section's colour, on its icon.
  const TINT: Record<string, string> = { appearance: '#ef79a8', desktop: '#5b8cff', input: '#9b87ff', datetime: '#eba23a', apps: '#45c07f', storage: '#f08a4b', about: '#9aa3b5' };

  let section = $state<Id>((shell.settingsPage in SECTIONS ? shell.settingsPage : 'home') as Id);
  $effect(() => {
    const p = shell.settingsPage as Id;
    if (p === 'home' || p in SECTIONS) section = p;
  });
  const go = (id: Id) => {
    section = id;
    shell.settingsPage = id;
    filter.q = '';
  };
  const meta = $derived(section === 'home' ? null : SECTIONS[section]);
  const searching = $derived(filter.q.trim().length > 0);

  function close() {
    shell.sheet = null;
    act.refocus();
  }
</script>

<div class="scrim" transition:fade={{ duration: 220 }} onpointerdown={close} role="presentation"></div>
<div class="sheet" transition:rise role="dialog" aria-label="Settings">
  <div class="bar">
    <div class="lead">
      <span class="brand"><Settings2 size={17} strokeWidth={1.8} /></span>
      <span class="title">{searching ? 'Search' : (meta?.[0] ?? 'Settings')}</span>
    </div>
    <label class="s-search">
      <Search size={15} strokeWidth={1.8} />
      <input bind:value={filter.q} placeholder="Search settings" spellcheck="false" />
      {#if searching}<button class="clr" onclick={() => (filter.q = '')} aria-label="Clear"><X size={13} /></button>{/if}
    </label>
    <div class="trail">
      <button class="icon-btn" onclick={close} use:tip={{ label: 'Close', keys: 'Esc' }}><X size={17} strokeWidth={1.8} /></button>
    </div>
  </div>
  <div class="body">
    <nav class="side">
      <button class="s-item" class:on={!searching && section === 'home'} onclick={() => go('home')}><House size={16} strokeWidth={1.8} /><span>Home</span></button>
      <div class="s-div"></div>
      {#each Object.entries(SECTIONS) as [id, [label, I]] (id)}
        <button class="s-item" class:on={!searching && section === id} onclick={() => go(id as Id)} style:--c={TINT[id]}><I size={16} strokeWidth={1.8} /><span>{label}</span></button>
      {/each}
    </nav>
    <main class="stage">
      {#key searching ? '?' : section}
        <div class="content" in:fly={{ y: 12, duration: 340, easing: cubicOut }}>
          {#if searching}
            <header class="hd"><div><h1>Results</h1><p>Settings matching “{filter.q.trim()}”.</p></div></header>
            {#each Object.entries(SECTIONS) as [id, [label, , V]] (id)}
              <section class="found"><h2>{label}</h2><V /></section>
            {/each}
          {:else if meta}
            {@const V = meta[2]}
            {@const I = meta[1]}
            <header class="hd">
              <span class="hi" style:--c={TINT[section]}><I size={20} strokeWidth={1.7} /></span>
              <div><h1>{meta[0]}</h1><p>{meta[3]}</p></div>
            </header>
            <V />
          {:else}
            <header class="hd welcome">
              <span class="av">{(shell.fullName || shell.user).slice(0, 1).toUpperCase()}</span>
              <div><h1>Hi, {(shell.fullName || shell.user).split(' ')[0]}</h1><p>Make VeilOS yours. Pick a section, or search above.</p></div>
            </header>
            <div class="cards">
              {#each Object.entries(SECTIONS) as [id, [label, I, , desc]] (id)}
                <button class="cardlink" onclick={() => go(id as Id)}>
                  <span class="hi sm" style:--c={TINT[id]}><I size={18} strokeWidth={1.7} /></span>
                  <span class="ct"><b>{label}</b><em>{desc}</em></span>
                  <ChevronRight size={16} strokeWidth={1.8} />
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/key}
    </main>
  </div>
</div>

<style>
  .scrim {
    position: fixed;
    inset: 0 0 52px;
    background: rgba(0, 0, 0, 0.32);
    pointer-events: auto;
  }
  .sheet {
    position: fixed;
    left: 50%;
    top: calc((100vh - 52px) / 2);
    width: min(1040px, calc(100vw - 32px));
    height: min(720px, calc(100vh - 52px - 32px));
    translate: -50% -50%;
    display: flex;
    flex-direction: column;
    border-radius: 20px;
    background: var(--surface);
    box-shadow:
      0 0 0 1px var(--line),
      0 30px 90px -20px rgba(0, 0, 0, 0.6);
    pointer-events: auto;
    overflow: hidden;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 54px;
    padding: 0 10px 0 16px;
    flex: none;
  }
  .lead,
  .trail {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }
  .trail {
    justify-content: flex-end;
  }
  .brand {
    display: grid;
    place-items: center;
  }
  .title {
    font-weight: 600;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s-search {
    flex: 0 1 420px;
    display: flex;
    align-items: center;
    gap: 9px;
    height: 34px;
    padding: 0 10px 0 11px;
    border-radius: 11px;
    background: var(--bg);
    border: 1px solid var(--line);
    color: var(--faint);
    transition:
      border-color var(--t),
      box-shadow var(--t);
  }
  .s-search:focus-within {
    border-color: color-mix(in srgb, var(--text) 26%, transparent);
    box-shadow: 0 0 0 4px color-mix(in srgb, var(--text) 6%, transparent);
  }
  .s-search input {
    flex: 1;
    min-width: 0;
    border: 0;
    outline: none;
    background: none;
    color: var(--text);
    font: 13.5px var(--font);
  }
  .clr {
    display: grid;
    color: var(--muted);
  }
  .body {
    flex: 1;
    min-height: 0;
    display: flex;
    padding: 0 8px 8px 0;
  }
  .side {
    width: 230px;
    flex: none;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 4px 8px 0 10px;
    overflow-y: auto;
  }
  .s-item {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 36px;
    padding: 0 8px 0 11px;
    border-radius: var(--r-md);
    color: var(--muted);
    text-align: left;
    white-space: nowrap;
    transition:
      background var(--t-fast) var(--ease),
      color var(--t-fast);
  }
  .s-item span {
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .s-item:hover {
    background: var(--hover);
    color: var(--text);
  }
  .s-item.on {
    background: var(--press);
    color: var(--text);
  }
  .s-div {
    height: 1px;
    margin: 6px 10px;
    background: var(--line);
  }
  .stage {
    position: relative;
    flex: 1;
    min-width: 0;
    overflow-y: auto;
    border-radius: var(--radius);
    background: var(--bg);
    box-shadow: 0 0 0 1px var(--line);
  }
  .content {
    max-width: 720px;
    margin: 0 auto;
    padding: 40px 36px 80px;
  }
  .hd {
    display: flex;
    align-items: center;
    gap: 16px;
    margin-bottom: 22px;
  }
  .hi {
    display: grid;
    place-items: center;
    width: 46px;
    height: 46px;
    flex: none;
    border-radius: 15px;
    color: var(--c, var(--text));
    background:
      radial-gradient(120% 90% at 30% 0%, color-mix(in srgb, var(--c, var(--text)) 22%, transparent), transparent 60%),
      color-mix(in srgb, var(--c, var(--text)) 10%, var(--bg));
    box-shadow: inset 0 1px 0 color-mix(in srgb, var(--c, var(--text)) 18%, transparent);
  }
  .s-item > :global(svg) {
    color: var(--c, currentColor);
  }
  .hi.sm {
    width: 38px;
    height: 38px;
    border-radius: 12px;
  }
  .av {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    flex: none;
    border-radius: 50%;
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
    font-size: 22px;
    font-weight: 650;
  }
  h1 {
    margin: 0;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .hd p {
    margin: 3px 0 0;
    color: var(--muted);
  }
  .cards {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 10px;
  }
  .cardlink {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 14px;
    border-radius: 16px;
    background: color-mix(in srgb, var(--text) 3.5%, transparent);
    color: var(--faint);
    text-align: left;
    transition:
      background var(--t-fast),
      transform var(--t) var(--spring);
  }
  .cardlink:hover {
    background: color-mix(in srgb, var(--text) 6%, transparent);
  }
  .cardlink:active {
    transform: scale(0.98);
  }
  .ct {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .ct b {
    color: var(--text);
    font-weight: 600;
  }
  .ct em {
    font-style: normal;
    font-size: 12.5px;
    color: var(--muted);
  }
  .found h2 {
    margin: 26px 0 0;
    font-size: 15px;
    font-weight: 650;
  }
  .found:not(:has(:global(.row:not(.hidden)))) {
    display: none;
  }
  .content :global(.group) {
    margin-top: 20px;
  }
  .content :global(.gtitle) {
    margin: 0 6px 8px;
  }
  .content :global(.card) {
    border-radius: 18px;
    background: color-mix(in srgb, var(--text) 3.5%, transparent);
    box-shadow: none;
  }
  .content :global(.row) {
    padding: 14px 20px;
    min-height: 58px;
  }
  .content :global(.row .label) {
    font-size: 14px;
  }
  .content :global(.row .desc) {
    font-size: 12.5px;
  }
  .content :global(.note) {
    margin: 10px 6px 0;
    color: var(--muted);
    font-size: 12.5px;
  }
  .content :global(.err) {
    color: #ff8f8f;
  }
</style>
