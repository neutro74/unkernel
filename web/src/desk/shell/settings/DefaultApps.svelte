<script lang="ts">
  import Group from '../ui/Group.svelte';
  import Row from '../ui/Row.svelte';
  import { sh, shell } from '../state.svelte.ts';

  // Each kind: the file types it takes over, and the apps that can (by their desktop categories).
  const KINDS = [
    { id: 'web', label: 'Web browser', desc: 'Links and web pages.', mimes: ['x-scheme-handler/http', 'x-scheme-handler/https', 'text/html'], cats: ['WebBrowser'] },
    { id: 'files', label: 'Files', desc: 'Folders.', mimes: ['inode/directory'], cats: ['FileManager'] },
    { id: 'text', label: 'Text editor', desc: 'Text files and code.', mimes: ['text/plain'], cats: ['TextEditor', 'IDE'] },
    { id: 'images', label: 'Pictures', desc: 'Photos and images.', mimes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'], cats: ['Viewer', 'Graphics', 'Photography'] },
    { id: 'video', label: 'Videos & music', desc: 'Video and audio files.', mimes: ['video/mp4', 'video/webm', 'video/x-matroska', 'audio/mpeg', 'audio/ogg', 'audio/flac'], cats: ['Player', 'Video', 'Audio', 'AudioVideo'] },
    { id: 'pdf', label: 'Documents', desc: 'PDFs.', mimes: ['application/pdf'], cats: ['Viewer', 'Office'] },
  ];
  let current = $state<Record<string, string>>({});
  let err = $state('');
  let missing = $state(false);

  sh(`command -v xdg-mime >/dev/null || exit 3; for m in ${KINDS.map((k) => k.mimes[0]).join(' ')}; do printf '%s=%s\\n' "$m" "$(xdg-mime query default "$m")"; done`)
    .then((out) => {
      const by = Object.fromEntries(out.split('\n').map((l) => l.split('=') as [string, string]));
      current = Object.fromEntries(KINDS.map((k) => [k.id, (by[k.mimes[0]!] ?? '').replace(/\.desktop$/, '')]));
    })
    .catch((e) => (String(e.message).includes('exit 3') ? (missing = true) : (err = String(e.message ?? e))));

  const choices = (cats: string[]) => shell.apps.map((a) => a.app).filter((a) => !a.id.startsWith('veil-') && a.categories.some((c) => cats.includes(c)));
  async function set(kind: (typeof KINDS)[number], id: string) {
    err = '';
    try {
      await sh('d="$1"; shift; xdg-mime default "$d.desktop" "$@"', { args: [id, ...kind.mimes] });
      current = { ...current, [kind.id]: id };
    } catch (e) {
      err = String((e as Error).message ?? e);
    }
  }
</script>

{#if missing}
  <p class="note">Default apps need xdg-utils. Install it from the Store, or in a terminal: <code>sudo apt install xdg-utils</code></p>
{:else}
  <Group>
    {#each KINDS as k (k.id)}
      {@const list = choices(k.cats)}
      <Row label={k.label} desc={k.desc}>
        <select class="field" value={current[k.id] ?? ''} disabled={!list.length} onchange={(e) => set(k, (e.currentTarget as HTMLSelectElement).value)}>
          {#if !current[k.id]}<option value="">Not set</option>{/if}
          {#if current[k.id] && !list.some((a) => a.id === current[k.id])}<option value={current[k.id]}>{current[k.id]}</option>{/if}
          {#each list as a (a.id)}<option value={a.id}>{a.name}</option>{/each}
        </select>
      </Row>
    {/each}
  </Group>
{/if}
{#if err}<p class="note err">{err}</p>{/if}

<style>
  select {
    max-width: 240px;
  }
</style>
