<script lang="ts">
  // A playlist, album, Liked Songs or your library's songs by one artist, on the phone remote.
  import { Play, Shuffle } from "@lucide/svelte";
  import Artwork from "$lib/components/Artwork.svelte";
  import { parseTrackContinuation, parseTrackListPage } from "$lib/ytm/parse";
  import { sized } from "$lib/ytm/thumbs";
  import type { TrackListPage } from "$lib/ytm/types";
  import { remote } from "./app.svelte";
  import LoadMore from "./LoadMore.svelte";
  import PageState from "./PageState.svelte";
  import TrackRow from "./TrackRow.svelte";

  let { browseId }: { browseId: string } = $props();

  let page = $state<TrackListPage | null>(null);
  let error = $state("");

  $effect(() => {
    const key = `list:${browseId}`;
    error = "";
    // Not reading `page` here: that would make this effect rerun every time it's set.
    const known = remote.peek<TrackListPage>(key);
    page = known ?? null;
    if (known) return;
    remote
      .cached(key, async () => parseTrackListPage(await remote.browse({ browseId })))
      .then((p) => (page = p))
      .catch((e) => (error = e instanceof Error ? e.message : String(e)));
  });

  async function more() {
    if (!page?.continuation) return;
    const batch = parseTrackContinuation(await remote.browse({ continuation: page.continuation }), page.byline);
    page.tracks.push(...batch.tracks);
    page.continuation = batch.continuation;
  }

  const isAlbum = $derived(browseId.startsWith("MPRE"));
  const playable = $derived(page?.tracks.filter((t) => t.available) ?? []);

  function play(shuffle: boolean) {
    if (!page) return;
    const first = shuffle ? playable[Math.floor(Math.random() * playable.length)] : playable[0];
    if (page.playlistId) {
      if (shuffle && first) remote.playTrack(first, page.playlistId);
      else remote.playList(page.playlistId);
    } else if (first) remote.playTrack(first);
    if (remote.playback?.shuffle !== shuffle) remote.send({ action: "shuffle", on: shuffle });
    remote.openPlayer();
  }
</script>

{#if page}
  <header class="hero">
    <div class="cover"><Artwork src={sized(page.thumbnail, 544)} fallback={page.thumbnail} kind={isAlbum ? "album" : "playlist"} /></div>
    <h1>{page.title}</h1>
    {#if page.byline}<p class="byline">{page.byline}</p>{/if}
    <p class="sub">{[page.subtitle, page.secondSubtitle].filter(Boolean).join(" • ")}</p>
    <div class="actions">
      <button class="round" aria-label="Shuffle" onclick={() => play(true)} disabled={!playable.length}><Shuffle size={22} /></button>
      <button class="play" aria-label="Play" onclick={() => play(false)} disabled={!playable.length}>
        <Play size={28} fill="currentColor" />
      </button>
    </div>
  </header>
  {#each page.tracks as t, i (t.videoId + i)}
    <TrackRow
      track={t}
      cover={page.thumbnail}
      number={isAlbum ? i + 1 : undefined}
      onclick={() => {
        remote.playTrack(t, page?.playlistId);
      }}
    />
  {/each}
  {#if !page.tracks.length}<p class="empty">Nothing here yet.</p>{/if}
  {#if page.continuation}<LoadMore load={more} />{/if}
{:else}
  <PageState {error} />
{/if}

<style>
  .hero {
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 8px 24px 12px;
    text-align: center;
  }
  .cover {
    position: relative;
    width: min(62vw, 240px);
    aspect-ratio: 1;
    border-radius: var(--radius);
    overflow: hidden;
    box-shadow: 0 14px 40px rgb(0 0 0 / 0.5);
  }
  h1 {
    margin: 16px 0 0;
    font-size: 22px;
    font-weight: var(--weight-display);
  }
  .byline {
    margin: 4px 0 0;
    font-weight: 600;
  }
  .sub {
    margin: 4px 0 0;
    font-size: 13px;
    color: var(--muted);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 20px;
    margin-top: 14px;
  }
  .round {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    color: var(--muted);
    background: var(--surface-2);
  }
  .play {
    display: grid;
    place-items: center;
    width: 60px;
    height: 60px;
    border-radius: 50%;
    color: var(--accent-ink);
    background: var(--accent);
    box-shadow: 0 8px 24px var(--accent-glow);
  }
  .play:disabled,
  .round:disabled {
    opacity: 0.4;
  }
  .empty {
    padding: 24px;
    text-align: center;
    color: var(--muted);
  }
</style>
