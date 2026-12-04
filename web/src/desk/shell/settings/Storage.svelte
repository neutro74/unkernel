<script lang="ts">
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import { sh, shell, toast } from '../state.svelte.ts';

  let disk = $state<{ size: number; used: number; free: number } | null>(null);
  let parts = $state<Record<string, number>>({});
  let busy = $state('');
  let err = $state('');

  const SIZES = `
    df -B1 --output=size,used,avail / | tail -1
    for p in "$HOME/.cache" "$HOME/.local/share/Trash" /var/cache/apt/archives "$HOME/.var/app"; do
      printf '%s %s\\n' "$(du -sb "$p" 2>/dev/null | cut -f1)" "$p"
    done`;
  async function measure() {
    try {
      const [df, ...rest] = (await sh(SIZES)).split('\n');
      const [size, used, free] = df!.trim().split(/\s+/).map(Number);
      disk = { size: size!, used: used!, free: free! };
      parts = Object.fromEntries(rest.map((l) => { const i = l.indexOf(' '); return [l.slice(i + 1).replace(/^.*\/(\.cache|Trash|archives|app)$/, '$1'), Number(l.slice(0, i)) || 0]; }));
    } catch (e) {
      err = String((e as Error).message ?? e);
    }
  }
  measure();

  const fmt = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`);
  async function clean(what: string, script: string, root = false) {
    busy = what;
    err = '';
    try {
      await sh(script, { root });
      toast({ title: 'Cleaned up', body: what });
      await measure();
    } catch (e) {
      err = String((e as Error).message ?? e);
    }
    busy = '';
  }
</script>

<Group title="This computer">
  {#if disk}
    <Row label="{fmt(disk.used)} used" desc="{fmt(disk.free)} free of {fmt(disk.size)}. {shell.info.saved ? 'Saved in this browser, so it stays when you close the tab.' : 'Not saved: changes go away when the tab closes.'}" stack>
      <div class="meter"><span style:width="{Math.min(100, (disk.used / disk.size) * 100)}%"></span></div>
    </Row>
  {:else}
    <Row label="Measuring…" />
  {/if}
</Group>

<Group title="Tidy up">
  <Row label="Apps' temporary files" desc={`${fmt(parts['.cache'] ?? 0)}. Apps make these again when they need them.`}>
    <button class="btn" disabled={!!busy || !parts['.cache']} onclick={() => clean("Apps' temporary files", 'rm -rf "$HOME/.cache/"* 2>/dev/null; true')}>Clear</button>
  </Row>
  <Row label="Trash" desc={`${fmt(parts.Trash ?? 0)} in the Trash.`}>
    <button class="btn" disabled={!!busy || !parts.Trash} onclick={() => clean('Trash', 'rm -rf "$HOME/.local/share/Trash/files/"* "$HOME/.local/share/Trash/info/"* 2>/dev/null; true')}>Empty</button>
  </Row>
  <Row label="Downloaded installers" desc={`${fmt(parts.archives ?? 0)} of packages the Store already installed.`}>
    <button class="btn" disabled={!!busy || !parts.archives} onclick={() => clean('Downloaded installers', 'apt-get clean', true)}>Remove</button>
  </Row>
  <Row label="Unused Flatpak runtimes" desc="Parts of Flatpak apps nothing uses any more.">
    <button class="btn" disabled={!!busy} onclick={() => clean('Unused Flatpak runtimes', 'command -v flatpak >/dev/null || exit 0; flatpak uninstall --unused -y --noninteractive', true)}>Remove</button>
  </Row>
</Group>
{#if busy}<p class="note">Cleaning up {busy.toLowerCase()}…</p>{/if}
{#if err}<p class="note err">{err}</p>{/if}

<style>
  .meter {
    width: 100%;
    height: 8px;
    margin-top: 6px;
    border-radius: 4px;
    background: var(--surface2);
    overflow: hidden;
  }
  .meter span {
    display: block;
    height: 100%;
    border-radius: 4px;
    background: var(--accent);
    transition: width var(--t-slow) var(--glide);
  }
</style>
