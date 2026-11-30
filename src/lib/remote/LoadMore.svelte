<script lang="ts">
  // Put at the end of a long list: calls `load` when it scrolls into view (and again
  // while it stays in view), so the next batch arrives as you get near the bottom.
  import { LoaderCircle } from "@lucide/svelte";

  interface Props {
    load: () => Promise<void>;
  }
  let { load }: Props = $props();

  let el = $state<HTMLElement>();
  let busy = $state(false);

  $effect(() => {
    if (!el) return;
    let visible = false;
    const run = async () => {
      if (busy) return;
      busy = true;
      try {
        await load();
      } catch {
        // Nothing more for now; scrolling back here tries again.
      } finally {
        busy = false;
      }
      // Still in view (a short batch): keep going.
      if (visible) requestAnimationFrame(run);
    };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) run();
    }, { rootMargin: "400px 0px" });
    io.observe(el);
    return () => io.disconnect();
  });
</script>

<div class="more" bind:this={el} aria-hidden="true">
  {#if busy}<LoaderCircle size={22} class="spin" />{/if}
</div>

<style>
  .more {
    display: grid;
    place-items: center;
    height: 56px;
    color: var(--muted);
  }
</style>
