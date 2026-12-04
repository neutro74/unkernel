<script lang="ts">
  // The clock's calendar: the time and date in full, and the month (today marked), paged by month.
  import { ChevronLeft, ChevronRight } from '@lucide/svelte';
  import { pop } from './motion.ts';
  import { shell } from './state.svelte.ts';
  import { prefs } from '../prefs.svelte.ts';

  const today = $derived(new Date(shell.clock));
  let offset = $state(0);
  const month = $derived(new Date(today.getFullYear(), today.getMonth() + offset, 1));
  const first = $derived.by(() => {
    // Weeks start where the locale starts them (Monday in most places, Sunday in some).
    const info = (new Intl.Locale(navigator.language) as Intl.Locale & { getWeekInfo?: () => { firstDay: number } }).getWeekInfo?.();
    return (info?.firstDay ?? 1) % 7;
  });
  const days = $derived.by(() => {
    const lead = (month.getDay() - first + 7) % 7;
    const n = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const out: (number | null)[] = Array(lead).fill(null);
    for (let d = 1; d <= n; d++) out.push(d);
    return out;
  });
  const names = $derived(Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 7 + first + i).toLocaleDateString(undefined, { weekday: 'narrow' })));
  const isToday = (d: number | null) => d !== null && offset === 0 && d === today.getDate();
  const time = $derived(today.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', ...(prefs.clock24 === null ? {} : { hourCycle: prefs.clock24 ? 'h23' : 'h12' }) }));
</script>

<div class="pop cal" transition:pop={{ origin: 'bottom right', y: 14, duration: 240 }} role="dialog" aria-label="Calendar">
  <div class="now">
    <b>{time}</b>
    <span>{today.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</span>
  </div>
  <div class="head">
    <span class="m">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</span>
    {#if offset}<button class="today" onclick={() => (offset = 0)}>Today</button>{/if}
    <button class="icon-btn" onclick={() => offset--} aria-label="Previous month"><ChevronLeft size={16} /></button>
    <button class="icon-btn" onclick={() => offset++} aria-label="Next month"><ChevronRight size={16} /></button>
  </div>
  <div class="grid">
    {#each names as n, i (i)}<span class="wd">{n}</span>{/each}
    {#each days as d, i (i)}<span class="d" class:on={isToday(d)}>{d ?? ''}</span>{/each}
  </div>
</div>

<style>
  .cal {
    position: fixed;
    right: 10px;
    bottom: 60px;
    width: 320px;
    padding: 18px 16px 14px;
    border-radius: 22px;
    background: var(--glass);
    -webkit-backdrop-filter: blur(36px) saturate(1.5);
    backdrop-filter: blur(36px) saturate(1.5);
    box-shadow:
      0 0 0 1px var(--line),
      var(--shadow);
    pointer-events: auto;
  }
  .now {
    display: flex;
    flex-direction: column;
    padding: 0 4px 14px;
    border-bottom: 1px solid var(--line);
  }
  .now b {
    font-size: 30px;
    font-weight: 650;
    letter-spacing: -0.02em;
    font-variant-numeric: tabular-nums;
  }
  .now span {
    color: var(--muted);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 12px 0 6px;
    padding-left: 4px;
  }
  .m {
    flex: 1;
    font-weight: 600;
  }
  .today {
    height: 28px;
    padding: 0 10px;
    border-radius: 8px;
    color: var(--muted);
    font-size: 12.5px;
  }
  .today:hover {
    background: var(--hover);
    color: var(--text);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(7, 1fr);
    gap: 2px;
    text-align: center;
  }
  .wd {
    padding: 6px 0;
    font-size: 11.5px;
    color: var(--faint);
    font-weight: 600;
  }
  .d {
    display: grid;
    place-items: center;
    height: 36px;
    border-radius: 50%;
    font-size: 13px;
    font-variant-numeric: tabular-nums;
  }
  .d.on {
    background: var(--accent);
    color: var(--onAccent);
    font-weight: 650;
  }
</style>
