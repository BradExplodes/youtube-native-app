<script lang="ts">
  // Your library on the phone remote: playlists (Liked Songs first), albums and artists.
  import { BROWSE } from "$lib/ytm/api";
  import {
    parseLibraryAlbums,
    parseLibraryAlbumsContinuation,
    parseLibraryArtists,
    parseLibraryArtistsContinuation,
    parseLibraryPlaylists,
    parseLibraryPlaylistsContinuation,
  } from "$lib/ytm/parse";
  import type { Raw } from "$lib/ytm/api";
  import { remote } from "./app.svelte";
  import LoadMore from "./LoadMore.svelte";
  import PageState from "./PageState.svelte";
  import TileRow from "./TileRow.svelte";

  type Kind = "playlists" | "albums" | "artists";
  interface Item {
    browseId: string;
    title: string;
    subtitle: string;
    thumbnail?: string;
  }
  interface List {
    items: Item[];
    continuation?: string;
  }

  const SOURCES: Record<Kind, { first: (r: Raw) => List; next: (r: Raw) => List }> = {
    playlists: { first: parseLibraryPlaylists, next: parseLibraryPlaylistsContinuation },
    albums: { first: parseLibraryAlbums, next: parseLibraryAlbumsContinuation },
    artists: {
      first: (r) => toItems(parseLibraryArtists(r)),
      next: (r) => toItems(parseLibraryArtistsContinuation(r)),
    },
  };
  function toItems(b: { items: { browseId: string; name: string; subtitle: string; thumbnail?: string }[]; continuation?: string }): List {
    return { items: b.items.map((a) => ({ ...a, title: a.name })), continuation: b.continuation };
  }

  const KEY = "ytmn.remote.libraryKind";
  let kind = $state<Kind>(readKind());
  function readKind(): Kind {
    try {
      const k = localStorage.getItem(KEY);
      return k === "albums" || k === "artists" ? k : "playlists";
    } catch {
      return "playlists";
    }
  }
  function pick(k: Kind) {
    kind = k;
    try {
      localStorage.setItem(KEY, k);
    } catch {
      // Not remembered.
    }
  }

  let list = $state<List | null>(null);
  let error = $state("");

  $effect(() => {
    const k = kind;
    const key = `library:${k}`;
    error = "";
    // Not reading `list` here: that would make this effect rerun every time it's set.
    const known = remote.peek<List>(key);
    list = known ?? null;
    if (known) return;
    remote
      .cached(key, async () => SOURCES[k].first(await remote.browse({ browseId: BROWSE[k] })))
      .then((l) => {
        if (k === kind) list = l;
      })
      .catch((e) => (error = e instanceof Error ? e.message : String(e)));
  });

  async function more() {
    if (!list?.continuation) return;
    const batch = SOURCES[kind].next(await remote.browse({ continuation: list.continuation }));
    list.items.push(...batch.items);
    list.continuation = batch.continuation;
  }

  const hasLiked = $derived(!!list?.items.some((i) => i.browseId === BROWSE.likedSongs));
</script>

<h1 class="page-title">Library</h1>
<div class="segments" role="tablist">
  {#each ["playlists", "albums", "artists"] as const as k (k)}
    <button role="tab" aria-selected={kind === k} class:on={kind === k} onclick={() => pick(k)}>
      {k[0].toUpperCase() + k.slice(1)}
    </button>
  {/each}
</div>

{#if kind === "playlists" && !hasLiked}
  <TileRow title="Liked Songs" subtitle="Your likes" onclick={() => remote.go({ kind: "list", browseId: BROWSE.likedSongs })} />
{/if}
{#if list}
  {#each list.items as item (item.browseId)}
    <TileRow
      title={item.title}
      subtitle={item.subtitle}
      thumbnail={item.thumbnail}
      kind={kind === "artists" ? "artist" : kind === "albums" ? "album" : "playlist"}
      onclick={() => remote.go({ kind: "list", browseId: item.browseId })}
    />
  {/each}
  {#if list.continuation}<LoadMore load={more} />{/if}
{:else}
  <PageState {error} />
{/if}

<style>
  .segments {
    display: flex;
    gap: 8px;
    padding: 0 16px 10px;
  }
  .segments button {
    padding: 8px 16px;
    font-size: 14px;
    font-weight: 600;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
  }
  .segments button.on {
    color: var(--bg);
    background: var(--text);
  }
</style>
