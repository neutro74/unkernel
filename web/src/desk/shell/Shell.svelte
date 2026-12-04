<script lang="ts">
  // VeilOS's shell: everything on screen that isn't a window. It sits over the desktop's canvas and lets the
  // pointer through wherever it draws nothing.
  import Dock from './Dock.svelte';
  import Launcher from './Launcher.svelte';
  import QuickSettings from './QuickSettings.svelte';
  import Calendar from './Calendar.svelte';
  import ContextMenu from './ContextMenu.svelte';
  import Toasts from './Toasts.svelte';
  import Settings from './settings/Settings.svelte';
  import { act, closePopovers, shell } from './state.svelte.ts';

  // A press anywhere outside the open popover (and the button that opens it) closes it.
  function away(e: PointerEvent) {
    const t = e.target as Element | null;
    if (t?.closest?.('.pop, [data-toggle]')) return;
    if (shell.launcher || shell.quick || shell.calendar || shell.menu) closePopovers();
  }
  // Alt tapped on its own while the launcher's search has the keyboard closes it (on the desktop, the desktop sees it).
  let altAlone = false;
  function up(e: KeyboardEvent) {
    if (e.key === 'Alt' && altAlone && shell.launcher && !(e.target instanceof HTMLCanvasElement)) {
      closePopovers();
      act.refocus();
    }
    altAlone = false;
  }
  function key(e: KeyboardEvent) {
    altAlone = e.key === 'Alt' && !e.repeat;
    if (e.key !== 'Escape') return;
    if (shell.menu || shell.launcher || shell.quick || shell.calendar) {
      closePopovers();
      act.refocus();
      e.stopPropagation();
    } else if (shell.sheet && !(e.target as Element)?.closest?.('input, select, textarea')) {
      shell.sheet = null;
      act.refocus();
    }
  }
</script>

<svelte:window onpointerdowncapture={away} onkeydowncapture={key} onkeyupcapture={up} />

{#if !shell.kiosk}
  <Dock />
  {#if shell.launcher}<Launcher />{/if}
  {#if shell.quick}<QuickSettings />{/if}
  {#if shell.calendar}<Calendar />{/if}
  {#if shell.sheet === 'settings'}<Settings />{/if}
{/if}
{#if shell.menu}{#key shell.menu.key}<ContextMenu menu={shell.menu} />{/key}{/if}
<Toasts />
