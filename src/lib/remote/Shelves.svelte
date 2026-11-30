<script lang="ts">
  // Rows of shelves (Home, the charts, a genre…) on the phone remote: songs in pages of
  // four you swipe through, cards in a sideways row, genre buttons as chips.
  import { ChevronRight } from "@lucide/svelte";
  import Artwork from "$lib/components/Artwork.svelte";
  import { sized } from "$lib/ytm/thumbs";
  import type { Shelf } from "$lib/ytm/types";
  import { remote } from "./app.svelte";
  import TrackRow from "./TrackRow.svelte";

  interface Props {
    shelves: Shelf[];
  }
  let { shelves }: Props = $props();
</script>

{#each shelves as shelf, i (i)}
  <section class="shelf">
    {#if shelf.title}
      <header>
        {#if shelf.strapline}<div class="strap">{shelf.strapline}</div>{/if}
        {#if shelf.more}
          <button class="title link" onclick={() => remote.openLink(shelf.more!)}>
            <h2>{shelf.title}</h2>
            <ChevronRight size={20} />
          </button>
        {:else}
          <h2 class="title">{shelf.title}</h2>
        {/if}
      </header>
    {/if}

    {#if shelf.tracks.length}
      <div class="pages">
        {#each shelf.tracks as t (t.videoId)}
          <div class="cell"><TrackRow track={t} onclick={() => remote.playTrack(t)} /></div>
        {/each}
      </div>
    {/if}

    {#if shelf.tiles.length}
      <div class="cards">
        {#each shelf.tiles as t, j (j)}
          <button class="card" onclick={() => remote.openTile(t)}>
            <span class="cover" class:round={t.kind === "artist"}>
              <Artwork src={sized(t.thumbnail, 300)} fallback={t.thumbnail} kind={t.kind} lazy />
            </span>
            <span class="name">{t.title}</span>
            {#if t.subtitle}<span class="sub">{t.subtitle}</span>{/if}
          </button>
        {/each}
      </div>
    {/if}

    {#if shelf.buttons.length}
      <div class="chips" class:grid={shelf.grid}>
        {#each shelf.buttons as b, j (j)}
          <button class="chip" style:--stripe={b.color ?? "var(--line-strong)"} onclick={() => remote.openLink(b.link)}>{b.title}</button>
        {/each}
      </div>
    {/if}
  </section>
{/each}

<style>
  .shelf {
    padding: 14px 0 6px;
  }
  header {
    padding: 0 16px 8px;
  }
  .strap {
    font-size: 12px;
    color: var(--muted);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .title {
    display: flex;
    align-items: center;
    gap: 2px;
    margin: 0;
    color: var(--text);
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: var(--weight-display);
  }
  .link {
    padding: 0;
    text-align: left;
  }

  /* Songs: columns of four rows, swiped through a page at a time. */
  .pages {
    display: grid;
    grid-template-rows: repeat(4, auto);
    grid-auto-flow: column;
    grid-auto-columns: 88%;
    overflow-x: auto;
    scroll-snap-type: x mandatory;
    scrollbar-width: none;
  }
  .cell {
    scroll-snap-align: start;
    min-width: 0;
  }

  .cards {
    display: flex;
    gap: 12px;
    padding: 0 16px;
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scroll-padding: 0 16px;
    scrollbar-width: none;
  }
  .pages::-webkit-scrollbar,
  .cards::-webkit-scrollbar,
  .chips::-webkit-scrollbar {
    display: none;
  }
  .card {
    flex: none;
    width: 140px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    text-align: left;
    scroll-snap-align: start;
  }
  .cover {
    position: relative;
    width: 140px;
    height: 140px;
    border-radius: var(--radius);
    overflow: hidden;
    margin-bottom: 4px;
  }
  .cover.round {
    border-radius: 50%;
  }
  .card:active .cover {
    opacity: 0.75;
  }
  .name {
    font-weight: 600;
    font-size: 14px;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .sub {
    font-size: 12px;
    color: var(--muted);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .chips {
    display: flex;
    gap: 8px;
    padding: 0 16px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .chips.grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    overflow: visible;
  }
  .chip {
    flex: none;
    padding: 12px 14px;
    font-weight: 600;
    text-align: left;
    background: var(--surface-2);
    border-radius: var(--radius-sm);
    border-left: 4px solid var(--stripe);
  }
  .chip:active {
    background: var(--surface-3);
  }
</style>
