<script lang="ts">
  // Notifications: a card each at the top right, gone after a few seconds (or straight to quick settings
  // when Do not disturb is on).
  import { flip } from 'svelte/animate';
  import { X } from '@lucide/svelte';
  import { pop } from './motion.ts';
  import { shell } from './state.svelte.ts';
</script>

<div class="toasts">
  {#each shell.toasts as t (t.id)}
    <div class="toast" animate:flip={{ duration: 240 }} transition:pop={{ origin: 'top right', y: -10, duration: 260 }}>
      {#if t.icon}<img src={t.icon} alt="" />{/if}
      <div class="tx">
        <b>{t.title}</b>
        {#if t.body}<span>{t.body}</span>{/if}
      </div>
      {#if t.action}<button class="btn" onclick={() => { t.action!.run(); shell.toasts = shell.toasts.filter((x) => x.id !== t.id); }}>{t.action.label}</button>{/if}
      <button class="x" onclick={() => (shell.toasts = shell.toasts.filter((x) => x.id !== t.id))} aria-label="Dismiss"><X size={14} /></button>
    </div>
  {/each}
</div>

<style>
  .toasts {
    position: fixed;
    top: 12px;
    right: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 360px;
    max-width: calc(100vw - 24px);
  }
  .toast {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 12px 12px 12px 14px;
    border-radius: 16px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(30px) saturate(1.5);
    backdrop-filter: blur(30px) saturate(1.5);
    box-shadow:
      0 0 0 1px var(--line),
      var(--shadow);
    pointer-events: auto;
  }
  img {
    width: 32px;
    height: 32px;
    flex: none;
  }
  .tx {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    line-height: 1.3;
  }
  .tx b {
    font-weight: 600;
  }
  .tx span {
    color: var(--muted);
    font-size: 12.5px;
  }
  .x {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: 50%;
    color: var(--muted);
    flex: none;
  }
  .x:hover {
    background: var(--hover);
    color: var(--text);
  }
</style>
