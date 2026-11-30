<script lang="ts">
  // One song in a list on the phone remote: cover, title, artists, length.
  import Artwork from "$lib/components/Artwork.svelte";
  import { sized } from "$lib/ytm/thumbs";
  import type { Track } from "$lib/ytm/types";
  import { remote } from "./app.svelte";

  interface Props {
    track: Track;
    /** Cover to show when the song has none of its own (album tracks). */
    cover?: string;
    /** Show the track number instead of a cover (albums). */
    number?: number;
    /** Show the album after the artists. */
    album?: boolean;
    onclick: () => void;
  }
  let { track, cover, number, album = false, onclick }: Props = $props();

  const playing = $derived(remote.playback?.videoId === track.videoId);
  const artists = $derived(track.artists.map((a) => a.name).join(", "));
</script>

<button class="row" class:playing class:unavailable={!track.available} disabled={!track.available} {onclick}>
  {#if number !== undefined}
    <span class="num">{number}</span>
  {:else}
    <span class="thumb"><Artwork src={sized(track.thumbnail ?? cover, 120)} fallback={track.thumbnail ?? cover} lazy /></span>
  {/if}
  <span class="text">
    <span class="title truncate">{track.title}</span>
    <span class="sub truncate">
      {#if track.explicit}<span class="e" aria-label="Explicit">E</span>{/if}{artists}{album && track.album ? ` • ${track.album.name}` : ""}
    </span>
  </span>
  {#if track.duration}<span class="dur">{track.duration}</span>{/if}
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 60px;
    padding: 6px 16px;
    text-align: left;
  }
  .row:active:not(:disabled) {
    background: var(--surface-2);
  }
  .unavailable {
    opacity: 0.4;
  }
  .thumb {
    position: relative;
    flex: none;
    width: 48px;
    height: 48px;
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .num {
    flex: none;
    width: 28px;
    text-align: center;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .title {
    font-weight: 600;
  }
  .playing .title {
    color: var(--accent-hover);
  }
  .sub,
  .dur {
    font-size: 13px;
    color: var(--muted);
  }
  .dur {
    font-variant-numeric: tabular-nums;
  }
  .e {
    display: inline-grid;
    place-items: center;
    width: 15px;
    height: 15px;
    margin-right: 5px;
    border-radius: 3px;
    font-size: 9px;
    font-weight: 700;
    color: var(--bg);
    background: var(--muted);
    vertical-align: 1px;
  }
</style>
