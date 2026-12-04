<script lang="ts">
  // A menu (right-click on the desktop, a window's title, a dock entry): Veil's menu, placed so it stays on
  // screen, with the keyboard's arrows and Enter.
  import { autofocus, pop } from './motion.ts';
  import { act, closePopovers, type Menu } from './state.svelte.ts';

  let { menu }: { menu: Menu } = $props();
  let el = $state<HTMLElement>();
  let pos = $state({ x: -9999, y: -9999 });
  let sel = $state(-1);
  const live = $derived(menu.items.map((it, i) => ({ it, i })).filter(({ it }) => it.label && !it.disabled));

  $effect(() => {
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight;
    let x = menu.align === 'right' ? menu.x - w : menu.x;
    let y = menu.above ? menu.y - h : menu.y;
    if (menu.above && !menu.align) x -= w / 2;
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    y = Math.max(8, Math.min(y, innerHeight - h - 8));
    pos = { x, y };
  });

  function run(i: number) {
    const it = menu.items[i];
    if (!it?.action || it.disabled) return;
    closePopovers();
    act.refocus();
    it.action();
  }
  function key(e: KeyboardEvent) {
    const k = live.findIndex(({ i }) => i === sel);
    if (e.key === 'ArrowDown') sel = live[(k + 1) % live.length]?.i ?? -1;
    else if (e.key === 'ArrowUp') sel = live[(k - 1 + live.length) % live.length]?.i ?? -1;
    else if (e.key === 'Enter' && sel >= 0) run(sel);
    else return;
    e.preventDefault();
  }
</script>

<div
  class="pop menu"
  bind:this={el}
  style:left="{pos.x}px"
  style:top="{pos.y}px"
  transition:pop={{ origin: menu.above ? 'bottom' : 'top left', y: menu.above ? 6 : -6, duration: 180 }}
  role="menu"
  tabindex="-1"
  use:autofocus
  onkeydown={key}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#each menu.items as it, i (i)}
    {#if it.sep}
      <div class="sep"></div>
    {:else if it.heading}
      <div class="hd">{it.heading}</div>
    {:else}
      <button
        class="it"
        class:danger={it.danger}
        class:sel={sel === i}
        disabled={it.disabled}
        role="menuitem"
        onpointerenter={() => (sel = i)}
        onclick={() => run(i)}
      >
        <span class="ic">{#if it.icon}{@html it.icon}{/if}</span>
        <span class="lb">{it.label}</span>
        {#if it.checked}<span class="ck"></span>{/if}
        {#if it.hint}<span class="kbd">{it.hint}</span>{/if}
      </button>
    {/if}
  {/each}
</div>

<style>
  .menu {
    position: fixed;
    min-width: 210px;
    max-width: 320px;
    padding: 5px;
    border-radius: 14px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(30px) saturate(1.5);
    backdrop-filter: blur(30px) saturate(1.5);
    box-shadow:
      0 0 0 1px var(--line),
      var(--shadow);
    outline: none;
    pointer-events: auto;
    z-index: 5;
  }
  .it {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 34px;
    padding: 0 10px 0 9px;
    border-radius: 9px;
    color: var(--text);
    font-size: 13px;
    text-align: left;
    white-space: nowrap;
  }
  .it.sel {
    background: var(--hover);
  }
  .it:active {
    background: var(--press);
  }
  .it:disabled {
    opacity: 0.4;
  }
  .it.danger {
    color: #ff8f8f;
  }
  :global([data-scheme='light']) .it.danger {
    color: #d93036;
  }
  .ic {
    display: grid;
    place-items: center;
    width: 16px;
    color: var(--muted);
  }
  .danger .ic {
    color: inherit;
  }
  .lb {
    flex: 1;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .ck {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--accent);
  }
  .sep {
    height: 1px;
    margin: 5px 8px;
    background: var(--line);
  }
  .hd {
    padding: 7px 10px 4px;
    color: var(--faint);
    font-size: 11.5px;
    font-weight: 600;
  }
</style>
