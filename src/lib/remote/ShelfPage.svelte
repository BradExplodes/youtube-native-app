<script lang="ts">
  // Home, or another page of shelves (the charts, new releases, a genre) on the phone remote.
  import { Settings, Smartphone, X } from "@lucide/svelte";
  import { parseShelfContinuation, parseShelfPage } from "$lib/ytm/shelves";
  import type { ShelfPage } from "$lib/ytm/types";
  import { remote } from "./app.svelte";
  import { isStandalone } from "./client";
  import LoadMore from "./LoadMore.svelte";
  import PageState from "./PageState.svelte";
  import Shelves from "./Shelves.svelte";

  interface Props {
    browseId: string;
    params?: string;
    home?: boolean;
  }
  let { browseId, params, home = false }: Props = $props();

  // Home's mood chips ("Energize", "Relax"…) narrow it in place.
  let chip = $state<string | undefined>(undefined);
  const key = $derived(`shelves:${browseId}:${chip ?? params ?? ""}`);

  let page = $state<ShelfPage | null>(null);
  let error = $state("");

  $effect(() => {
    const k = key;
    const request = { browseId, ...((chip ?? params) ? { params: chip ?? params } : {}) };
    error = "";
    // Not reading `page` here: that would make this effect rerun every time it's set.
    const known = remote.peek<ShelfPage>(k);
    page = known ?? null;
    if (known) return;
    remote
      .cached(k, async () => parseShelfPage(await remote.browse(request)))
      .then((p) => {
        if (k === key) page = p;
      })
      .catch((e) => (error = e instanceof Error ? e.message : String(e)));
  });

  async function more() {
    if (!page?.continuation) return;
    const batch = parseShelfContinuation(await remote.browse({ continuation: page.continuation }));
    page.shelves.push(...batch.shelves);
    page.continuation = batch.continuation;
  }

  // "Add to your home screen", until it's done or dismissed.
  const HELP_KEY = "ytmn.remote.installHint";
  // Each page is built afresh when you open it, so the first value of `home` is the one.
  // svelte-ignore state_referenced_locally
  let showHint = $state(home && !isStandalone() && !readFlag());
  function readFlag() {
    try {
      return localStorage.getItem(HELP_KEY) === "dismissed";
    } catch {
      return false;
    }
  }
  function dismissHint() {
    showHint = false;
    try {
      localStorage.setItem(HELP_KEY, "dismissed");
    } catch {
      // Not remembered.
    }
  }
</script>

{#if home}
  <div class="title-row">
    <h1 class="page-title">Home</h1>
    <button class="settings" aria-label="Settings" onclick={() => remote.go({ kind: "settings" })}><Settings size={24} /></button>
  </div>
  {#if showHint}
    <div class="hint">
      <Smartphone size={22} />
      <button class="hint-text" onclick={() => (remote.helpOpen = true)}>
        <strong>Add the remote to your home screen</strong>
        <span>It opens full-screen, like an app. Show me how</span>
      </button>
      <button class="hint-close" aria-label="Dismiss" onclick={dismissHint}><X size={18} /></button>
    </div>
  {/if}
{:else if page?.title}
  <h1 class="page-title">{page.title}</h1>
{/if}

{#if page}
  {#if page.chips.length}
    <div class="chips">
      {#each page.chips as c (c.title)}
        {@const on = c.params === chip || (!chip && c.selected)}
        <button class="chip" class:on onclick={() => (chip = on ? undefined : c.params)}>{c.title}</button>
      {/each}
    </div>
  {/if}
  <Shelves shelves={page.shelves} />
  {#if page.continuation}<LoadMore load={more} />{/if}
{:else}
  <PageState {error} />
{/if}

<style>
  .title-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-right: 6px;
  }
  .settings {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: 50%;
    color: var(--muted);
  }
  .settings:active {
    background: var(--surface-2);
  }
  .hint {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0 16px 8px;
    padding: 12px 8px 12px 14px;
    color: var(--accent-hover);
    background: var(--accent-soft);
    border-radius: var(--radius);
  }
  .hint-text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    text-align: left;
    color: var(--text);
  }
  .hint-text span {
    font-size: 13px;
    color: var(--muted);
    text-decoration: underline;
  }
  .hint-close {
    display: grid;
    place-items: center;
    width: 36px;
    height: 36px;
    color: var(--muted);
  }
  .chips {
    display: flex;
    gap: 8px;
    padding: 4px 16px 6px;
    overflow-x: auto;
    scrollbar-width: none;
  }
  .chips::-webkit-scrollbar {
    display: none;
  }
  .chip {
    flex: none;
    padding: 8px 14px;
    font-size: 14px;
    font-weight: 600;
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: 999px;
  }
  .chip.on {
    color: var(--bg);
    background: var(--text);
  }
</style>
