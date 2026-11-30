<script lang="ts">
  // The bar above the tabs while you browse: what's playing, play/pause, and a thin
  // progress line. Tap it (or swipe it up) for the full now-playing sheet.
  import { Pause, Play } from "@lucide/svelte";
  import Artwork from "$lib/components/Artwork.svelte";
  import { sized } from "$lib/ytm/thumbs";
  import { remote } from "./app.svelte";

  const p = $derived(remote.playback);

  let now = $state(performance.now());
  $effect(() => {
    if (!p?.playing || remote.playerOpen) return;
    const id = setInterval(() => (now = performance.now()), 1000);
    return () => clearInterval(id);
  });
  const pct = $derived(p?.duration ? Math.min(100, (remote.positionNow(now) / p.duration) * 100) : 0);

  function toggle(e: MouseEvent) {
    e.stopPropagation();
    if (!p) return;
    remote.setPlayback({ ...p, position: remote.positionNow(), playing: !p.playing });
    remote.send({ action: "toggle" });
  }

  // A short upward swipe opens the sheet too.
  let startY: number | null = null;
  function touchStart(e: TouchEvent) {
    startY = e.touches[0].clientY;
  }
  function touchEnd(e: TouchEvent) {
    if (startY !== null && startY - e.changedTouches[0].clientY > 30) remote.openPlayer();
    startY = null;
  }
</script>

{#if p?.videoId}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="mini" onclick={() => remote.openPlayer()} ontouchstart={touchStart} ontouchend={touchEnd}>
    <span class="thumb"><Artwork src={sized(p.artwork, 120)} fallback={p.artwork} /></span>
    <button class="text" aria-label="Open now playing: {p.title}">
      <span class="title truncate">{p.title}</span>
      <span class="sub truncate">{p.artist}</span>
    </button>
    <button class="toggle" aria-label={p.playing ? "Pause" : "Play"} onclick={toggle}>
      {#if p.playing}<Pause size={24} fill="currentColor" />{:else}<Play size={24} fill="currentColor" />{/if}
    </button>
    <span class="bar" style:--pct="{pct}%" aria-hidden="true"></span>
  </div>
{/if}

<style>
  .mini {
    position: relative;
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0 8px 6px;
    padding: 8px 6px 8px 8px;
    background: var(--surface-3);
    border-radius: var(--radius);
    box-shadow: 0 6px 20px rgb(0 0 0 / 0.4);
    overflow: hidden;
  }
  .thumb {
    position: relative;
    flex: none;
    width: 42px;
    height: 42px;
    border-radius: 6px;
    overflow: hidden;
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    text-align: left;
  }
  .title {
    font-weight: 600;
    font-size: 14px;
  }
  .sub {
    font-size: 12px;
    color: var(--muted);
  }
  .toggle {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
  }
  .bar {
    position: absolute;
    left: 8px;
    right: 8px;
    bottom: 0;
    height: 2px;
    background: linear-gradient(to right, var(--text) var(--pct), rgb(255 255 255 / 0.15) var(--pct));
  }
</style>
