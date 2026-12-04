<script lang="ts">
  // Quick settings, from the status button: you, the toggles people reach for (dark mode, do not disturb),
  // the accent, the notifications that waited, and power. Everything else is a click away in Settings.
  import { CalendarDays, Moon, Sun, BellOff, Bell, Wifi, WifiOff, Settings, Power, Maximize, Minimize, PanelsTopLeft, Download, Trash2 } from '@lucide/svelte';
  import { pop } from './motion.ts';
  import { tip } from './tooltip.js';
  import { act, closePopovers, openMenu, shell } from './state.svelte.ts';
  import { prefs, setPref } from '../prefs.svelte.ts';
  import { ACCENTS, isDark, type Mode } from './theme.ts';
  import { hostTheme } from './host.ts';
  import { glyphSvg } from './icons.ts';
  import * as L from 'lucide';

  const mode = $derived<Mode>(prefs.theme === 'veil' ? (hostTheme.mode ?? 'dark') : prefs.theme);
  const dark = $derived(isDark(mode));

  function settings(page = 'home') {
    closePopovers();
    shell.settingsPage = page;
    shell.sheet = 'settings';
  }
  function power(ev: MouseEvent) {
    const r = (ev.currentTarget as HTMLElement).getBoundingClientRect();
    const s = (n: L.IconNode) => glyphSvg(n, 16);
    openMenu({
      x: r.right,
      y: r.top - 6,
      above: true,
      align: 'right',
      items: [
        { label: 'Restart', icon: s(L.RotateCcw), action: () => act.power('restart') },
        { label: 'Shut down', icon: s(L.Power), danger: true, action: () => act.power('shutdown') },
      ],
    });
  }
</script>

<div class="pop quick" transition:pop={{ origin: 'bottom right', y: 14, duration: 240 }} role="dialog" aria-label="Quick settings">
  <header>
    <span class="av">{(shell.fullName || shell.user).slice(0, 1).toUpperCase()}</span>
    <span class="who"><b>{shell.fullName || shell.user}</b><em>VeilOS</em></span>
    <button class="icon-btn" onclick={() => settings()} use:tip={'Settings'}><Settings size={17} strokeWidth={1.8} /></button>
    <button class="icon-btn" data-toggle onclick={power} use:tip={'Power'}><Power size={17} strokeWidth={1.8} /></button>
  </header>

  <button class="date" onclick={() => { shell.quick = false; shell.calendar = true; }}>
    <span>{new Date(shell.clock).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
    <CalendarDays size={15} strokeWidth={1.8} />
  </button>

  <div class="tiles">
    <button class="tile" class:on={dark} onclick={() => setPref('theme', dark ? 'light' : 'dark')}>
      <span class="ic">{#if dark}<Moon size={17} strokeWidth={1.9} />{:else}<Sun size={17} strokeWidth={1.9} />{/if}</span>
      <span class="tt"><b>Dark mode</b><em>{dark ? 'On' : 'Off'}</em></span>
    </button>
    <button class="tile" class:on={prefs.quiet} onclick={() => setPref('quiet', !prefs.quiet)}>
      <span class="ic">{#if prefs.quiet}<BellOff size={17} strokeWidth={1.9} />{:else}<Bell size={17} strokeWidth={1.9} />{/if}</span>
      <span class="tt"><b>Do not disturb</b><em>{prefs.quiet ? 'On' : 'Off'}</em></span>
    </button>
    <div class="tile static" class:on={shell.online}>
      <span class="ic">{#if shell.online}<Wifi size={17} strokeWidth={1.9} />{:else}<WifiOff size={17} strokeWidth={1.9} />{/if}</span>
      <span class="tt"><b>Internet</b><em>{shell.online ? 'Connected' : 'Offline'}</em></span>
    </div>
    {#if shell.host}
      <button class="tile" class:on={shell.hostFull} onclick={() => act.host('fullscreen')}>
        <span class="ic">{#if shell.hostFull}<Minimize size={17} strokeWidth={1.9} />{:else}<Maximize size={17} strokeWidth={1.9} />{/if}</span>
        <span class="tt"><b>Full screen</b><em>{shell.hostFull ? 'On' : 'Off'}</em></span>
      </button>
    {:else}
      <button class="tile" onclick={() => { closePopovers(); act.openStore(); }}>
        <span class="ic"><Download size={17} strokeWidth={1.9} /></span>
        <span class="tt"><b>Updates</b><em>{shell.updates ? `${shell.updates} ready` : 'Up to date'}</em></span>
      </button>
    {/if}
  </div>

  <div class="accents" role="radiogroup" aria-label="Accent">
    {#each ACCENTS as a (a.id)}
      <button
        class="sw"
        class:on={prefs.accent === a.id}
        style:--c={a.hex ?? 'var(--text)'}
        role="radio"
        aria-checked={prefs.accent === a.id}
        onclick={() => setPref('accent', a.id)}
        use:tip={a.name}
      ></button>
    {/each}
    <button class="more" onclick={() => settings('appearance')}>More</button>
  </div>

  {#if shell.missed.length}
    <div class="notes">
      <div class="nh"><span>Notifications</span><button class="icon-btn sm" onclick={() => (shell.missed = [])} use:tip={'Clear all'}><Trash2 size={14} /></button></div>
      {#each [...shell.missed].reverse() as n (n.id)}
        <div class="note"><b>{n.title}</b>{#if n.body}<span>{n.body}</span>{/if}</div>
      {/each}
    </div>
  {/if}

  {#if shell.host}
    <footer>
      <button class="link" onclick={() => { closePopovers(); act.host('shards'); }}><PanelsTopLeft size={15} strokeWidth={1.8} />Back to Veil</button>
      <button class="link" onclick={() => { closePopovers(); act.host('machines'); }}>Virtual Machines</button>
    </footer>
  {/if}
</div>

<style>
  .quick {
    position: fixed;
    right: 10px;
    bottom: 60px;
    width: 360px;
    max-height: calc(100vh - 96px);
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px;
    border-radius: 22px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(36px) saturate(1.5);
    backdrop-filter: blur(36px) saturate(1.5);
    box-shadow:
      0 0 0 1px var(--line),
      var(--shadow);
    pointer-events: auto;
  }
  header {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .av {
    display: grid;
    place-items: center;
    width: 38px;
    height: 38px;
    border-radius: 50%;
    background: var(--raised);
    box-shadow: inset 0 0 0 1px var(--line);
    font-size: 15px;
    font-weight: 650;
  }
  .who {
    flex: 1;
    display: flex;
    flex-direction: column;
    line-height: 1.25;
    min-width: 0;
  }
  .who b {
    font-weight: 600;
  }
  .who em {
    font-style: normal;
    font-size: 12px;
    color: var(--muted);
  }
  .date {
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 36px;
    margin: -4px 0;
    padding: 0 12px;
    border-radius: 12px;
    color: var(--muted);
    font-size: 13px;
  }
  .date:hover {
    background: var(--hover);
    color: var(--text);
  }
  .tiles {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .tile {
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 10px;
    border-radius: 16px;
    background: var(--surface2);
    box-shadow: inset 0 0 0 1px var(--line);
    text-align: left;
    transition:
      background var(--t-fast),
      transform var(--t) var(--spring);
  }
  button.tile:hover {
    background: var(--raised);
  }
  button.tile:active {
    transform: scale(0.96);
  }
  .ic {
    display: grid;
    place-items: center;
    width: 34px;
    height: 34px;
    flex: none;
    border-radius: 50%;
    background: var(--raised);
    color: var(--muted);
    transition:
      background var(--t) var(--ease),
      color var(--t);
  }
  .tile.on .ic {
    background: var(--accent);
    color: var(--onAccent);
  }
  .tt {
    display: flex;
    flex-direction: column;
    min-width: 0;
    line-height: 1.25;
  }
  .tt b {
    font-size: 13px;
    font-weight: 600;
    white-space: nowrap;
  }
  .tt em {
    font-style: normal;
    font-size: 12px;
    color: var(--muted);
  }
  .accents {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 2px;
  }
  .sw {
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--c);
    box-shadow: inset 0 0 0 1px var(--line);
    transition: transform var(--t) var(--spring), box-shadow var(--t);
  }
  .sw:hover {
    transform: scale(1.12);
  }
  .sw.on {
    box-shadow:
      0 0 0 2px var(--bg),
      0 0 0 4px var(--c);
  }
  .more {
    margin-left: auto;
    color: var(--muted);
    font-size: 12.5px;
  }
  .more:hover {
    color: var(--text);
  }
  .notes {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .nh {
    display: flex;
    align-items: center;
    justify-content: space-between;
    color: var(--muted);
    font-size: 12px;
    font-weight: 600;
  }
  .note {
    display: flex;
    flex-direction: column;
    padding: 9px 12px;
    border-radius: 12px;
    background: var(--surface2);
    font-size: 12.5px;
  }
  .note span {
    color: var(--muted);
  }
  footer {
    display: flex;
    gap: 6px;
    padding-top: 12px;
    border-top: 1px solid var(--line);
  }
  .link {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    height: 32px;
    padding: 0 10px;
    border-radius: 10px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .link:hover {
    background: var(--hover);
    color: var(--text);
  }
</style>
