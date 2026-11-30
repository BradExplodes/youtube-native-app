<script lang="ts">
  // The now-playing sheet on the phone remote. It slides up over whatever page you were
  // on; swipe it down (or tap the arrow) to get back to that page. The queue lives here too.
  import { tick } from "svelte";
  import {
    ChevronDown,
    Gauge,
    ListMusic,
    Music,
    Pause,
    Play,
    Repeat,
    Repeat1,
    Shuffle,
    SkipBack,
    SkipForward,
    Volume1,
    Volume2,
    VolumeX,
  } from "@lucide/svelte";
  import Artwork from "$lib/components/Artwork.svelte";
  import type { QueueItem, RepeatMode } from "$lib/ipc";
  import { toSlider, toVolume } from "$lib/volume";
  import { sized } from "$lib/ytm/thumbs";
  import { remote } from "./app.svelte";

  const p = $derived(remote.playback);

  // ---- speed, the same choices as on the PC
  const RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  const rate = $derived(p?.rate || 1);
  const isRate = (r: number) => Math.abs(r - rate) < 0.01;
  let speedOpen = $state(false);
  function setRate(value: number) {
    speedOpen = false;
    if (p) remote.setPlayback({ ...p, position: remote.positionNow(), rate: value });
    remote.send({ action: "rate", value });
  }
  let view = $state<"player" | "queue">("player");

  const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

  // ---- the clock, moving on smoothly between the PC's once-a-second updates
  let now = $state(performance.now());
  $effect(() => {
    if (!p?.playing || !remote.playerOpen) return;
    const id = setInterval(() => (now = performance.now()), 250);
    return () => clearInterval(id);
  });
  const duration = $derived(p?.duration || 0);
  const livePos = $derived(remote.positionNow(now));
  let dragPos = $state<number | null>(null);
  const shownPos = $derived(dragPos ?? livePos);
  const posPct = $derived(duration ? Math.min(100, (shownPos / duration) * 100) : 0);

  function commitSeek(e: Event) {
    const seconds = Number((e.currentTarget as HTMLInputElement).value);
    dragPos = null;
    if (p) remote.setPlayback({ ...p, position: seconds });
    remote.send({ action: "seek", seconds });
  }

  function togglePlay() {
    if (!p) return;
    remote.setPlayback({ ...p, position: remote.positionNow(), playing: !p.playing });
    remote.send({ action: "toggle" });
  }

  const NEXT_REPEAT: Record<RepeatMode, RepeatMode> = { NONE: "ALL", ALL: "ONE", ONE: "NONE" };
  const REPEAT_LABEL: Record<RepeatMode, string> = { NONE: "Repeat: off", ALL: "Repeat: playlist", ONE: "Repeat: this song" };
  const repeat = $derived<RepeatMode>(p?.repeat ?? "NONE");
  function cycleRepeat() {
    if (!p) return;
    const mode = NEXT_REPEAT[repeat];
    remote.playback = { ...p, repeat: mode };
    remote.send({ action: "repeat", mode });
  }
  function toggleShuffle() {
    if (!p) return;
    const on = !p.shuffle;
    remote.playback = { ...p, shuffle: on };
    remote.send({ action: "shuffle", on });
  }

  // ---- volume: changes as you drag, at most every 80 ms
  let dragVol = $state<number | null>(null);
  const shownVol = $derived(dragVol ?? (p?.muted ? 0 : (p?.volume ?? 100)));
  let volTimer: ReturnType<typeof setTimeout> | null = null;
  const sliderVolume = (e: Event) => Math.round(toVolume(Number((e.currentTarget as HTMLInputElement).value)));
  function onVolume(e: Event) {
    dragVol = sliderVolume(e);
    if (volTimer) return;
    volTimer = setTimeout(() => {
      volTimer = null;
      if (dragVol !== null) remote.send({ action: "volume", value: dragVol });
    }, 80);
  }
  function commitVolume(e: Event) {
    const value = sliderVolume(e);
    if (p) remote.playback = { ...p, volume: value, muted: false };
    dragVol = null;
    remote.send({ action: "volume", value });
  }

  // ---- queue
  let list = $state<HTMLElement>();
  async function showQueue() {
    view = view === "queue" ? "player" : "queue";
    if (view === "queue") {
      await tick();
      list?.querySelector(".current")?.scrollIntoView({ block: "center" });
    }
  }
  function jump(item: QueueItem, index: number) {
    if (!item.current) remote.send({ action: "queueJump", index, videoId: item.videoId });
  }

  // ---- swipe down to close
  let sheet = $state<HTMLElement>();
  let dragY = $state(0);
  let dragging = $state(false);

  $effect(() => {
    if (!sheet) return;
    let startX = 0;
    let startY = 0;
    let startT = 0;
    let tracking = false;
    let decided = false;

    const onStart = (e: TouchEvent) => {
      const target = e.target as HTMLElement;
      // Sliders keep their own drag; a scrolled list scrolls back up first.
      if (target.closest("input[type=range]")) return;
      const scroller = target.closest<HTMLElement>(".queue");
      if (scroller && scroller.scrollTop > 0) return;
      tracking = true;
      decided = false;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startT = performance.now();
    };
    const onMove = (e: TouchEvent) => {
      if (!tracking) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (!decided) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        decided = true;
        // Only a mostly-downward swipe moves the sheet.
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy)) {
          tracking = false;
          return;
        }
        dragging = true;
      }
      e.preventDefault();
      dragY = Math.max(0, dy);
    };
    const onEnd = () => {
      if (!tracking) return;
      tracking = false;
      if (!dragging) return;
      const speed = dragY / Math.max(1, performance.now() - startT);
      dragging = false;
      if (dragY > 120 || speed > 0.6) remote.playerOpen = false;
      dragY = 0;
    };
    sheet.addEventListener("touchstart", onStart, { passive: true });
    sheet.addEventListener("touchmove", onMove, { passive: false });
    sheet.addEventListener("touchend", onEnd);
    sheet.addEventListener("touchcancel", onEnd);
    return () => {
      sheet?.removeEventListener("touchstart", onStart);
      sheet?.removeEventListener("touchmove", onMove);
      sheet?.removeEventListener("touchend", onEnd);
      sheet?.removeEventListener("touchcancel", onEnd);
    };
  });

  // Back to the player view each time the sheet closes.
  $effect(() => {
    if (!remote.playerOpen) {
      view = "player";
      speedOpen = false;
    }
  });
</script>

<div
  class="sheet"
  class:open={remote.playerOpen}
  class:dragging
  bind:this={sheet}
  style:--drag="{dragY}px"
  role="dialog"
  aria-label="Now playing"
  aria-hidden={!remote.playerOpen}
  inert={!remote.playerOpen}
>
  <header>
    <button class="icon" aria-label="Close" onclick={() => (remote.playerOpen = false)}><ChevronDown size={28} /></button>
    <div class="grip" aria-hidden="true"></div>
    <div class="right">
      {#if p?.videoId}
        <button
          class="icon"
          class:on={!isRate(1)}
          aria-label="Speed: {isRate(1) ? 'normal' : `${rate}×`}"
          aria-haspopup="true"
          aria-expanded={speedOpen}
          onclick={() => (speedOpen = !speedOpen)}
        >
          {#if isRate(1)}<Gauge size={24} />{:else}<span class="rate">{rate}×</span>{/if}
        </button>
      {/if}
      <button class="icon" class:on={view === "queue"} aria-label="Queue" aria-pressed={view === "queue"} onclick={showQueue}>
        <ListMusic size={24} />
      </button>
    </div>
  </header>

  {#if speedOpen}
    <button class="scrim" aria-label="Close speed" onclick={() => (speedOpen = false)}></button>
    <div class="rates" role="radiogroup" aria-label="Speed">
      <div class="eyebrow">Speed</div>
      {#each RATES as r (r)}
        <button role="radio" aria-checked={isRate(r)} class:on={isRate(r)} onclick={() => setRate(r)}>
          {r}×{#if r === 1}<span class="normal">Normal</span>{/if}
        </button>
      {/each}
    </div>
  {/if}

  {#if view === "queue"}
    <section class="queue" aria-label="Queue" bind:this={list}>
      <h2>Up next</h2>
      {#if remote.queue.length}
        <ul>
          {#each remote.queue as item, i (item.videoId + i)}
            <li>
              <button class="row" class:current={item.current} aria-current={item.current ? "true" : undefined} onclick={() => jump(item, i)}>
                <span class="thumb"><Artwork src={sized(item.thumbnail, 120)} fallback={item.thumbnail} lazy /></span>
                <span class="text">
                  <span class="title truncate">{item.title}</span>
                  <span class="sub truncate">{item.artist}</span>
                </span>
                <span class="dur">{item.duration}</span>
              </button>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="empty">The queue is empty.</p>
      {/if}
    </section>
  {:else if p?.videoId}
    <section class="player">
      <div class="cover">
        <Artwork src={sized(p.artwork, 544)} fallback={p.artwork} icon={56} />
      </div>
      <div class="meta">
        <h1 class="truncate">{p.title}</h1>
        <p class="truncate">{[p.artist, p.album].filter(Boolean).join(" • ")}</p>
      </div>

      <div class="seek">
        <input
          class="slider"
          type="range"
          min="0"
          max={Math.max(1, Math.floor(duration))}
          step="1"
          value={Math.floor(shownPos)}
          style:--pct="{posPct}%"
          aria-label="Position"
          aria-valuetext="{fmt(shownPos)} of {fmt(duration)}"
          oninput={(e) => (dragPos = Number(e.currentTarget.value))}
          onchange={commitSeek}
        />
        <div class="times"><span>{fmt(shownPos)}</span><span>{fmt(duration)}</span></div>
      </div>

      <div class="controls">
        <button class="ctl small" class:on={p.shuffle} aria-label="Shuffle" aria-pressed={p.shuffle} onclick={toggleShuffle}>
          <Shuffle size={22} />
        </button>
        <button class="ctl" aria-label="Previous" onclick={() => remote.send({ action: "previous" })}>
          <SkipBack size={30} fill="currentColor" />
        </button>
        <button class="ctl play" aria-label={p.playing ? "Pause" : "Play"} onclick={togglePlay}>
          {#if p.playing}<Pause size={34} fill="currentColor" />{:else}<Play size={34} fill="currentColor" />{/if}
        </button>
        <button class="ctl" aria-label="Next" onclick={() => remote.send({ action: "next" })}>
          <SkipForward size={30} fill="currentColor" />
        </button>
        <button class="ctl small" class:on={repeat !== "NONE"} aria-label={REPEAT_LABEL[repeat]} onclick={cycleRepeat}>
          {#if repeat === "ONE"}<Repeat1 size={22} />{:else}<Repeat size={22} />{/if}
        </button>
      </div>

      <div class="volume">
        {#if shownVol === 0}<VolumeX size={18} />{:else if toSlider(shownVol) < 50}<Volume1 size={18} />{:else}<Volume2 size={18} />{/if}
        <input
          class="slider"
          type="range"
          min="0"
          max="100"
          step="1"
          value={toSlider(shownVol)}
          style:--pct="{toSlider(shownVol)}%"
          aria-label="Volume"
          aria-valuetext="{shownVol}%"
          oninput={onVolume}
          onchange={commitVolume}
        />
      </div>
    </section>
  {:else}
    <section class="player nothing">
      <Music size={40} />
      <p>Nothing's playing.</p>
    </section>
  {/if}
</div>

<style>
  .sheet {
    position: absolute;
    inset: 0;
    z-index: 20;
    display: flex;
    flex-direction: column;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    background: radial-gradient(120% 60% at 50% 0%, var(--surface-3), var(--bg) 75%);
    transform: translateY(100%);
    transition: transform 0.32s var(--ease);
    touch-action: pan-x pan-y;
  }
  .sheet.open {
    transform: translateY(var(--drag));
  }
  .sheet.dragging {
    transition: none;
  }

  /* The grip stays centred however many buttons sit on the right. */
  header {
    display: grid;
    grid-template-columns: 1fr auto 1fr;
    align-items: center;
    padding: 6px 8px 0;
  }
  .right {
    display: flex;
    justify-self: end;
  }
  .grip {
    width: 40px;
    height: 5px;
    border-radius: 999px;
    background: var(--line-strong);
  }
  .icon {
    display: grid;
    place-items: center;
    width: 48px;
    height: 48px;
    border-radius: 50%;
    color: var(--muted);
  }
  .icon.on {
    color: var(--accent);
  }

  .player {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 18px;
    padding: 8px 24px 20px;
  }
  .nothing {
    align-items: center;
    color: var(--muted);
  }
  .cover {
    position: relative;
    /* Never squashed by a short screen: the column must not shrink it. */
    flex: none;
    width: min(100%, 44vh);
    aspect-ratio: 1;
    margin: 0 auto;
    border-radius: var(--radius-lg);
    overflow: hidden;
    box-shadow: 0 18px 48px rgb(0 0 0 / 0.5);
  }
  .meta h1 {
    margin: 0;
    font-size: 21px;
    font-weight: var(--weight-display);
  }
  .meta p {
    margin: 4px 0 0;
    color: var(--muted);
  }
  .seek input,
  .volume input {
    width: 100%;
  }
  .times {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
    font-size: 12px;
    color: var(--muted);
    font-variant-numeric: tabular-nums;
  }
  .controls {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .ctl {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    color: var(--text);
  }
  .ctl.small {
    width: 48px;
    height: 48px;
    color: var(--muted);
  }
  .ctl.small.on {
    color: var(--accent);
  }
  .ctl:active {
    background: var(--surface-3);
  }
  .ctl.play {
    width: 76px;
    height: 76px;
    color: var(--accent-ink);
    background: var(--accent);
    box-shadow: 0 8px 28px var(--accent-glow);
  }
  .ctl.play:active {
    background: var(--accent-hover);
  }
  .volume {
    display: flex;
    align-items: center;
    gap: 12px;
    color: var(--muted);
  }

  /* Speed: a small menu under its button. */
  .rate {
    font-size: 14px;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .scrim {
    position: absolute;
    inset: 0;
    z-index: 1;
    cursor: default;
  }
  .rates {
    position: absolute;
    top: calc(env(safe-area-inset-top) + 56px);
    right: calc(env(safe-area-inset-right) + 56px);
    z-index: 2;
    display: flex;
    flex-direction: column;
    min-width: 150px;
    padding: 6px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    box-shadow: 0 12px 32px rgb(0 0 0 / 0.5);
  }
  .rates .eyebrow {
    padding: 6px 10px 4px;
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--faint);
  }
  .rates button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-height: 42px;
    padding: 0 10px;
    font-size: 15px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    text-align: left;
    border-radius: var(--radius-sm);
  }
  .rates button:active {
    background: var(--surface-2);
  }
  .rates button.on {
    color: var(--accent-hover);
  }
  .rates .normal {
    font-size: 12px;
    font-weight: 500;
    color: var(--muted);
  }

  .queue {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 12px;
  }
  .queue h2 {
    margin: 4px 16px 8px;
    font-size: 20px;
    font-weight: var(--weight-display);
  }
  .queue ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    padding: 6px 16px;
    min-height: 60px;
    text-align: left;
  }
  .row:active {
    background: var(--surface-2);
  }
  .row.current {
    background: var(--accent-soft);
  }
  .row.current .title {
    color: var(--accent-hover);
  }
  .thumb {
    position: relative;
    flex: none;
    width: 48px;
    height: 48px;
    border-radius: var(--radius-sm);
    overflow: hidden;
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
  .sub,
  .dur {
    font-size: 13px;
    color: var(--muted);
  }
  .empty {
    padding: 24px;
    text-align: center;
    color: var(--muted);
  }
</style>
