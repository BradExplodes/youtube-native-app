<script lang="ts">
  // While a page loads: a spinner, or what went wrong.
  import { LoaderCircle } from "@lucide/svelte";

  let { error = "" }: { error?: string } = $props();
</script>

<div class="state" role={error ? "alert" : "status"}>
  {#if error}
    <p>{error}</p>
  {:else}
    <LoaderCircle size={28} class="spin" />
  {/if}
</div>

<style>
  .state {
    display: grid;
    place-items: center;
    min-height: 40vh;
    padding: 24px;
    color: var(--muted);
    text-align: center;
  }
  p {
    margin: 0;
    max-width: 32ch;
  }
</style>
