<script lang="ts">
  // An album, playlist, artist or song as a list row on the phone remote (search, the library).
  import { ChevronRight } from "@lucide/svelte";
  import Artwork from "$lib/components/Artwork.svelte";
  import { sized } from "$lib/ytm/thumbs";

  interface Props {
    title: string;
    subtitle?: string;
    thumbnail?: string;
    kind?: "album" | "playlist" | "artist" | "song" | "video";
    /** Leads to a page (shows an arrow) rather than playing. */
    opens?: boolean;
    onclick: () => void;
  }
  let { title, subtitle = "", thumbnail, kind = "playlist", opens = true, onclick }: Props = $props();
</script>

<button class="row" {onclick}>
  <span class="thumb" class:round={kind === "artist"}>
    <Artwork src={sized(thumbnail, 120)} fallback={thumbnail} {kind} lazy />
  </span>
  <span class="text">
    <span class="title truncate">{title}</span>
    {#if subtitle}<span class="sub truncate">{subtitle}</span>{/if}
  </span>
  {#if opens}<ChevronRight size={18} />{/if}
</button>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 64px;
    padding: 6px 16px;
    text-align: left;
    color: var(--faint);
  }
  .row:active {
    background: var(--surface-2);
  }
  .thumb {
    position: relative;
    flex: none;
    width: 52px;
    height: 52px;
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .thumb.round {
    border-radius: 50%;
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
    color: var(--text);
  }
  .sub {
    font-size: 13px;
    color: var(--muted);
  }
</style>
