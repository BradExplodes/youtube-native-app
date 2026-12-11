<script lang="ts" module>
  // All the bars on screen move together off one timer, a dozen steps a second. A CSS
  // animation redraws at the display's full refresh rate (520 Hz on some screens), and
  // each redraw also repaints the blurred backgrounds around it: that cost ~48% of a
  // GPU for these few bars. Stepping them from a timer looks the same and costs ~2%.
  const STEP_MS = 80;
  let tick = $state(0);
  let users = 0;
  let timer: ReturnType<typeof setInterval> | undefined;

  /** Bars stand still when nobody can see them, or with "Reduce motion" on. */
  const holdStill = () =>
    document.visibilityState !== "visible" ||
    document.documentElement.classList.contains("reduce-motion") ||
    matchMedia("(prefers-reduced-motion: reduce)").matches;

  function start() {
    if (users++ === 0)
      timer = setInterval(() => {
        if (!holdStill()) tick++;
      }, STEP_MS);
  }
  function stop() {
    if (--users === 0) clearInterval(timer);
  }

  /** Each bar rises and falls on its own period, starting part-way through (the timings
   *  the CSS animation had). */
  const BARS = [
    { period: 1000, phase: 0.2 },
    { period: 750, phase: 0.67 },
    { period: 1100, phase: 0.09 },
    { period: 850, phase: 0.76 },
  ];
  /** Height (0.35 to 1) of a bar at a step: a smooth rise and fall, like ease-in-out. */
  const heightAt = (bar: (typeof BARS)[number], step: number) =>
    0.35 + 0.65 * ((1 - Math.cos(2 * Math.PI * ((step * STEP_MS) / bar.period + bar.phase))) / 2);
</script>

<script lang="ts">
  // Rounded sound bars growing from the middle: "this is what's playing". Frozen when paused.
  let { playing = true, size = 14 }: { playing?: boolean; size?: number } = $props();

  $effect(() => {
    if (!playing) return;
    start();
    return stop;
  });
  // The step shown: follows the timer while playing, and stays put when paused.
  let at = $state(tick);
  $effect(() => {
    if (playing) at = tick;
  });
</script>

<span class="eq" style:--size="{size}px" aria-hidden="true">
  {#each BARS as bar, i (i)}
    <i style:transform="scaleY({heightAt(bar, at).toFixed(3)})"></i>
  {/each}
</span>

<style>
  .eq {
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    width: calc(var(--size) * 1.05);
    height: var(--size);
    flex: none;
    color: var(--accent);
  }
  i {
    width: max(2px, calc(var(--size) * 0.14));
    height: 100%;
    border-radius: 999px;
    background: currentColor;
  }
</style>
