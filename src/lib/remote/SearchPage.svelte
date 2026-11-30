<script lang="ts">
  // Search on the phone remote: the best match, then songs, artists, albums, playlists, videos.
  import { Search, X } from "@lucide/svelte";
  import { parseSearch } from "$lib/ytm/search";
  import type { SearchResults, Tile } from "$lib/ytm/types";
  import { remote } from "./app.svelte";
  import PageState from "./PageState.svelte";
  import TileRow from "./TileRow.svelte";
  import TrackRow from "./TrackRow.svelte";

  // Kept between visits to the tab (the page itself is rebuilt each time).
  const KEY = "search:last";
  const last = remote.peek<{ query: string; results: SearchResults }>(KEY);

  let query = $state(last?.query ?? "");
  let results = $state<SearchResults | null>(last?.results ?? null);
  let searched = $state(last?.query ?? "");
  let busy = $state(false);
  let error = $state("");
  let input = $state<HTMLInputElement>();

  $effect(() => {
    if (!results) input?.focus();
  });

  async function run(e: SubmitEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) return;
    input?.blur();
    busy = true;
    error = "";
    try {
      results = parseSearch(await remote.browse({ query: q }));
      searched = q;
      remote.forget(KEY);
      await remote.cached(KEY, async () => ({ query: q, results: results! }));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      busy = false;
    }
  }

  function clear() {
    query = "";
    results = null;
    searched = "";
    remote.forget(KEY);
    input?.focus();
  }

  const opens = (t: Tile) => t.kind === "album" || t.kind === "playlist" || t.kind === "artist";
  const empty = $derived(
    !!results &&
      !results.top &&
      !results.songs.length &&
      !results.albums.length &&
      !results.artists.length &&
      !results.playlists.length &&
      !results.videos.length,
  );
</script>

<h1 class="page-title">Search</h1>
<form class="box" onsubmit={run}>
  <Search size={18} />
  <input
    bind:this={input}
    bind:value={query}
    type="search"
    enterkeyhint="search"
    placeholder="Songs, artists, albums…"
    aria-label="Search"
    autocomplete="off"
  />
  {#if query}<button type="button" class="clear" aria-label="Clear" onclick={clear}><X size={18} /></button>{/if}
</form>

{#if busy || error}
  <PageState {error} />
{:else if results}
  {#if results.top}
    {@const top = results.top}
    <h2 class="section">Top result</h2>
    <TileRow
      title={top.tile.title}
      subtitle={top.tile.subtitle}
      thumbnail={top.tile.thumbnail}
      kind={top.tile.kind}
      opens={opens(top.tile)}
      onclick={() => remote.openTile(top.tile)}
    />
    {#each top.tracks as t (t.videoId)}
      <TrackRow track={t} onclick={() => remote.playTrack(t)} />
    {/each}
  {/if}
  {#if results.songs.length}
    <h2 class="section">Songs</h2>
    {#each results.songs as t (t.videoId)}
      <TrackRow track={t} album onclick={() => remote.playTrack(t)} />
    {/each}
  {/if}
  {#each [["Artists", results.artists], ["Albums", results.albums], ["Playlists", results.playlists]] as const as [title, tiles] (title)}
    {#if tiles.length}
      <h2 class="section">{title}</h2>
      {#each tiles as t, i (i)}
        <TileRow title={t.title} subtitle={t.subtitle} thumbnail={t.thumbnail} kind={t.kind} onclick={() => remote.openTile(t)} />
      {/each}
    {/if}
  {/each}
  {#if results.videos.length}
    <h2 class="section">Videos</h2>
    {#each results.videos as t (t.videoId)}
      <TrackRow track={t} onclick={() => remote.playTrack(t)} />
    {/each}
  {/if}
  {#if empty}<p class="empty">Nothing found for “{searched}”.</p>{/if}
{/if}

<style>
  .box {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 16px 8px;
    padding: 0 6px 0 14px;
    color: var(--muted);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
  }
  .box:focus-within {
    border-color: var(--accent);
  }
  input {
    flex: 1;
    min-width: 0;
    padding: 12px 0;
    font: inherit;
    font-size: 16px; /* 16px or more: iOS doesn't zoom in on focus */
    color: var(--text);
    background: none;
    border: 0;
    outline: none;
    user-select: text;
  }
  input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
  }
  .section {
    margin: 16px 16px 4px;
    font-size: 18px;
    font-weight: var(--weight-display);
  }
  .empty {
    padding: 24px;
    text-align: center;
    color: var(--muted);
  }
</style>
