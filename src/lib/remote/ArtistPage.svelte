<script lang="ts">
  // An artist on the phone remote: top songs, then their albums, singles and the like.
  import { Play } from "@lucide/svelte";
  import { parseArtistPage } from "$lib/ytm/search";
  import { sized } from "$lib/ytm/thumbs";
  import type { ArtistPage } from "$lib/ytm/types";
  import { remote } from "./app.svelte";
  import PageState from "./PageState.svelte";
  import Shelves from "./Shelves.svelte";
  import TrackRow from "./TrackRow.svelte";

  let { browseId }: { browseId: string } = $props();

  let page = $state<ArtistPage | null>(null);
  let error = $state("");

  $effect(() => {
    const key = `artist:${browseId}`;
    error = "";
    // Not reading `page` here: that would make this effect rerun every time it's set.
    const known = remote.peek<ArtistPage>(key);
    page = known ?? null;
    if (known) return;
    remote
      .cached(key, async () => parseArtistPage(await remote.browse({ browseId })))
      .then((p) => (page = p))
      .catch((e) => (error = e instanceof Error ? e.message : String(e)));
  });

  // Top songs play inside their own playlist, so the queue carries on through them.
  const playlistId = $derived(page?.allSongsId?.replace(/^VL/, ""));
  const shelves = $derived(page?.shelves.map((s) => ({ ...s, tracks: [], buttons: [], grid: false })) ?? []);

  function playAll() {
    if (playlistId) remote.playList(playlistId);
    else if (page?.topSongs[0]) remote.playTrack(page.topSongs[0]);
    remote.openPlayer();
  }
</script>

{#if page}
  <header class="hero" style:--banner={page.thumbnail ? `url("${sized(page.thumbnail, 900)}")` : "none"}>
    <div class="shade">
      <h1>{page.name}</h1>
      {#if page.subtitle}<p>{page.subtitle}</p>{/if}
      <button class="play" aria-label="Play {page.name}" onclick={playAll} disabled={!page.topSongs.length}>
        <Play size={26} fill="currentColor" />
      </button>
    </div>
  </header>
  {#if page.topSongs.length}
    <h2 class="section">Top songs</h2>
    {#each page.topSongs as t (t.videoId)}
      <TrackRow track={t} album onclick={() => remote.playTrack(t, playlistId)} />
    {/each}
    {#if page.allSongsId}
      <button class="all" onclick={() => remote.go({ kind: "list", browseId: page!.allSongsId! })}>See all songs</button>
    {/if}
  {/if}
  <Shelves {shelves} />
{:else}
  <PageState {error} />
{/if}

<style>
  .hero {
    margin: -8px 0 8px;
    aspect-ratio: 16 / 10;
    background: var(--banner) center / cover no-repeat, var(--surface-2);
  }
  .shade {
    position: relative;
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    height: 100%;
    padding: 16px;
    background: linear-gradient(to bottom, transparent 30%, var(--bg));
  }
  h1 {
    margin: 0;
    font-size: 30px;
    font-weight: var(--weight-display);
  }
  .hero p {
    margin: 2px 0 0;
    font-size: 13px;
    color: var(--muted);
  }
  .play {
    position: absolute;
    right: 16px;
    bottom: 12px;
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    color: var(--accent-ink);
    background: var(--accent);
    box-shadow: 0 8px 24px var(--accent-glow);
  }
  .section {
    margin: 8px 16px 4px;
    font-size: 20px;
    font-weight: var(--weight-display);
  }
  .all {
    margin: 4px 16px 0;
    padding: 8px 14px;
    font-size: 13px;
    font-weight: 600;
    border: 1px solid var(--line-strong);
    border-radius: 999px;
  }
</style>
