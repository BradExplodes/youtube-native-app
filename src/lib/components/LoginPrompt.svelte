<script lang="ts">
  import { LoaderCircle, MonitorCheck, RefreshCw, ShieldCheck } from "@lucide/svelte";
  import { onLoginClosed, showLogin } from "$lib/ipc";

  let waiting = $state(false);
  let error = $state("");

  // Closing the sign-in window without finishing: offer "Sign in" again.
  $effect(() => {
    const stop = onLoginClosed(() => (waiting = false));
    return () => {
      stop.then((fn) => fn());
    };
  });

  async function signIn() {
    error = "";
    waiting = true;
    try {
      await showLogin();
    } catch (e) {
      waiting = false;
      error = String(e);
    }
  }
</script>

<!-- Sits below the title bar, so the window can still be moved and closed. -->
<div class="overlay">
  <div class="modal-card card">
    <img class="mark" src="/logo.png" alt="" width="56" height="56" draggable="false" />
    <h1>Sign in to YouTube Music</h1>
    <p class="lead">Use your Google account to bring in your playlists, liked songs and mixes.</p>

    <ul>
      <li>
        <ShieldCheck size={18} />
        <span><b>You sign in on Google's own page.</b> This app never sees or saves your password.</span>
      </li>
      <li>
        <MonitorCheck size={18} />
        <span><b>Your sign-in stays on this PC.</b> There's no server of ours for it to go to.</span>
      </li>
      <li>
        <RefreshCw size={18} />
        <span><b>You should only need to do it once.</b> The app remembers you next time.</span>
      </li>
    </ul>

    <button class="btn-primary" onclick={signIn}>
      {waiting ? "Show the sign-in window" : "Continue to Google"}
    </button>

    <div class="status" role="status">
      {#if waiting}
        <LoaderCircle class="spin" size={14} />
        <span>Finish in the window that opened. It closes by itself.</span>
      {:else if error}
        <span>Couldn't open the sign-in window: {error}</span>
      {:else}
        <span>Opens in a new window. YouTube may ask about cookies first.</span>
      {/if}
    </div>
  </div>
</div>

<style>
  .overlay {
    position: fixed;
    inset: var(--titlebar) 0 0 0;
    z-index: 30;
    display: grid;
    /* `safe`: in a short window the top of the card stays reachable by scrolling. */
    place-items: safe center;
    padding: 16px;
    overflow: hidden auto;
    background: radial-gradient(circle 360px, rgb(255 65 54 / 0.16), transparent 65%) var(--bg);
  }
  .card {
    width: min(440px, 100%);
    padding: 32px 32px 26px;
  }
  .mark {
    margin: 0 auto 16px;
    filter: drop-shadow(0 0 24px var(--accent-glow));
  }
  h1 {
    margin: 0 0 8px;
    font-size: 24px;
    font-weight: var(--weight-display);
    letter-spacing: -0.02em;
    text-align: center;
  }
  .lead {
    margin: 0;
    color: var(--muted);
    line-height: 1.5;
    text-align: center;
  }
  ul {
    display: grid;
    gap: 14px;
    margin: 24px 0;
    padding: 0;
    list-style: none;
  }
  li {
    display: grid;
    grid-template-columns: 18px 1fr;
    gap: 12px;
    color: var(--muted);
    font-size: 13px;
    line-height: 1.5;
  }
  li :global(svg) {
    margin-top: 1px;
    color: var(--accent);
  }
  b {
    color: var(--text);
    font-weight: 600;
  }
  .btn-primary {
    width: 100%;
    font-weight: 600;
  }
  .btn-primary:hover:not(:disabled) {
    transform: none;
  }
  .status {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    min-height: 18px;
    margin-top: 12px;
    color: var(--muted);
    font-size: 12px;
    text-align: center;
  }
  .status :global(.spin) {
    flex: none;
    animation: spin 1s steps(12) infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
