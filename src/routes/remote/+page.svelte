<script lang="ts">
  // The phone remote: opened on a phone from the address the PC shows in Settings →
  // Phone remote, and served by the app itself (src-tauri/src/remote.rs). Plain web
  // page: no Tauri here, only fetch to the PC. Laid out like a music app: Home, Search
  // and Library tabs, a mini player, and a now-playing sheet you swipe down to close.
  import { onMount, tick } from "svelte";
  import { ChevronLeft, House, Library, LoaderCircle, Search, WifiOff } from "@lucide/svelte";
  import ArtistPage from "$lib/remote/ArtistPage.svelte";
  import InstallHelp from "$lib/remote/InstallHelp.svelte";
  import LibraryPage from "$lib/remote/LibraryPage.svelte";
  import ListPage from "$lib/remote/ListPage.svelte";
  import MiniPlayer from "$lib/remote/MiniPlayer.svelte";
  import NowPlaying from "$lib/remote/NowPlaying.svelte";
  import PairScreen from "$lib/remote/PairScreen.svelte";
  import SearchPage from "$lib/remote/SearchPage.svelte";
  import SettingsPage from "$lib/remote/SettingsPage.svelte";
  import ShelfPage from "$lib/remote/ShelfPage.svelte";
  import { boot, remote, type Tab } from "$lib/remote/app.svelte";
  import { isStandalone, loadToken, pair } from "$lib/remote/client";
  import { lockScreen } from "$lib/remote/lockscreen.svelte";

  let pairing = $state(false);

  async function tryPair(by: { secret: string } | { code: string } | { handoff: string }) {
    pairing = true;
    remote.pairError = "";
    try {
      const token = await pair(by, loadToken());
      await remote.start(token);
      // Paired in a browser tab: show how to put it on the home screen.
      if (!isStandalone() && !("handoff" in by)) remote.helpOpen = true;
    } catch (e) {
      remote.pairError = e instanceof Error ? e.message : String(e);
      remote.stage = "pair";
    } finally {
      pairing = false;
    }
  }

  onMount(() => {
    document.title = "Remote";
    const stops = [lockZoom(), paintEdges(), remote.installHistoryTrap()];
    boot(tryPair);
    lockScreen.resume();
    return () => {
      stops.forEach((s) => s());
      remote.stop();
    };
  });

  /** A remote shouldn't zoom when you tap buttons quickly or pinch by accident. */
  function lockZoom() {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const before = meta?.content;
    if (meta) meta.content = "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover";
    // iPhones ignore user-scalable=no in Safari; stopping the pinch gesture still works.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener("gesturestart", stop);
    return () => {
      if (meta && before) meta.content = before;
      document.removeEventListener("gesturestart", stop);
    };
  }

  /** Whatever might show around the edges (a bounce, the keyboard) matches the tab bar. */
  function paintEdges() {
    document.documentElement.style.background = "var(--surface)";
    document.body.style.background = "var(--surface)";
    return () => {};
  }

  // The phone's lock-screen card (when turned on) follows what the PC is playing.
  $effect(() => lockScreen.sync(remote.playback));

  // ---- scroll position: each page keeps its own, so Back returns to where you were
  let main = $state<HTMLElement>();
  let restoring = false;
  $effect(() => {
    const entry = remote.entry;
    restoring = true;
    (async () => {
      await tick();
      await new Promise(requestAnimationFrame);
      await tick();
      if (main && remote.entry === entry) main.scrollTop = entry.scroll;
      requestAnimationFrame(() => (restoring = false));
    })();
  });
  function onScroll() {
    if (!restoring && main) remote.saveScroll(main.scrollTop);
  }

  const TABS: { tab: Tab; label: string; icon: typeof House }[] = [
    { tab: "home", label: "Home", icon: House },
    { tab: "search", label: "Search", icon: Search },
    { tab: "library", label: "Library", icon: Library },
  ];
</script>

<svelte:head>
  <link rel="manifest" href="/remote.webmanifest" />
  <link rel="apple-touch-icon" href="/remote-touch-icon.png" />
  <meta name="theme-color" content="#0b0b0c" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <!-- Not "black-translucent": on iOS 26 that leaves a strip at the bottom of a home-screen
       app that nothing can be drawn into (WebKit bug 301108). -->
  <meta name="apple-mobile-web-app-status-bar-style" content="black" />
  <meta name="apple-mobile-web-app-title" content="Remote" />
</svelte:head>

<div class="remote">
  {#if remote.stage === "loading"}
    <div class="center"><LoaderCircle size={28} class="spin" /></div>
  {:else if remote.stage === "pair"}
    <PairScreen busy={pairing} error={remote.pairError} onpair={(code) => tryPair({ code })} />
  {:else}
    <div class="top">
      {#if !remote.connected}
        <div class="banner" role="status">
          <WifiOff size={16} />
          {remote.everConnected ? "Lost your PC. Reconnecting…" : "Connecting to your PC…"}
        </div>
      {:else if remote.loggedIn === false}
        <div class="banner" role="status">Sign in to YouTube Music on your PC to play music.</div>
      {/if}
      {#if remote.canGoBack}
        <button class="back" aria-label="Back" onclick={() => remote.back()}><ChevronLeft size={28} /></button>
      {/if}
    </div>

    <main bind:this={main} onscroll={onScroll}>
      {#key remote.entry}
        {@const page = remote.page}
        {#if page.kind === "home"}
          <ShelfPage browseId="FEmusic_home" home />
        {:else if page.kind === "search"}
          <SearchPage />
        {:else if page.kind === "library"}
          <LibraryPage />
        {:else if page.kind === "list"}
          <ListPage browseId={page.browseId} />
        {:else if page.kind === "artist"}
          <ArtistPage browseId={page.browseId} />
        {:else if page.kind === "shelves"}
          <ShelfPage browseId={page.browseId} params={page.params} />
        {:else if page.kind === "settings"}
          <SettingsPage />
        {/if}
      {/key}
    </main>

    {#if remote.notice}
      <div class="notice" class:top={remote.playerOpen} role="status">{remote.notice}</div>
    {/if}

    <footer>
      <MiniPlayer />
      <nav class="tabs" aria-label="Remote">
        {#each TABS as t (t.tab)}
          <button
            class:active={remote.tab === t.tab}
            aria-current={remote.tab === t.tab ? "page" : undefined}
            onclick={() => remote.showTab(t.tab)}
          >
            <t.icon size={24} /><span>{t.label}</span>
          </button>
        {/each}
      </nav>
    </footer>

    <NowPlaying />
    <InstallHelp />
  {/if}
</div>

<style>
  .remote {
    position: fixed;
    inset: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    padding: env(safe-area-inset-top) env(safe-area-inset-right) 0 env(safe-area-inset-left);
    font-size: 15px;
    background: var(--bg);
    -webkit-tap-highlight-color: transparent;
    touch-action: manipulation;
  }

  .center {
    flex: 1;
    display: grid;
    place-items: center;
  }

  :global(.spin) {
    animation: spin 0.9s linear infinite;
    color: var(--muted);
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .remote :global(.page-title) {
    margin: 12px 16px 12px;
    font-size: 30px;
    font-weight: var(--weight-display);
    letter-spacing: -0.01em;
  }
  /* Bigger sliders for fingers, with the thumb always showing (there's no hover). */
  .remote :global(input[type="range"].slider) {
    height: 32px;
  }
  .remote :global(input[type="range"].slider::-webkit-slider-runnable-track) {
    height: 6px;
    background: linear-gradient(to right, var(--accent) var(--pct), rgb(255 255 255 / 0.16) var(--pct));
  }
  .remote :global(input[type="range"].slider::-webkit-slider-thumb) {
    width: 20px;
    height: 20px;
    margin-top: -7px;
    opacity: 1;
  }

  .top {
    position: relative;
    flex: none;
  }
  .banner {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 10px 16px;
    font-size: 13px;
    background: var(--surface-3);
  }
  .back {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    margin: 4px 0 -4px 6px;
    border-radius: 50%;
  }
  .back:active {
    background: var(--surface-2);
  }

  main {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding-bottom: 12px;
  }

  .notice {
    position: absolute;
    left: 50%;
    bottom: calc(140px + env(safe-area-inset-bottom));
    /* Over the now-playing sheet too. */
    z-index: 30;
    transform: translateX(-50%);
    max-width: calc(100% - 32px);
    padding: 10px 16px;
    font-size: 13px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    border-radius: 18px;
    text-align: center;
    box-shadow: 0 8px 24px rgb(0 0 0 / 0.4);
  }
  /* Clear of the player's controls. */
  .notice.top {
    top: calc(60px + env(safe-area-inset-top));
    bottom: auto;
    width: max-content;
  }

  footer {
    flex: none;
    padding-top: 6px;
    background: linear-gradient(to bottom, transparent, var(--surface) 40%);
    margin-top: -16px;
    position: relative;
  }
  .tabs {
    display: flex;
    padding-bottom: env(safe-area-inset-bottom);
    background: var(--surface);
  }
  .tabs button {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 3px;
    padding: 8px 0 6px;
    font-size: 11px;
    color: var(--faint);
  }
  .tabs button.active {
    color: var(--text);
  }
</style>
