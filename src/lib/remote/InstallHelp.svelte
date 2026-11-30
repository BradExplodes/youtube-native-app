<script lang="ts">
  // "Add to your home screen": steps for this phone's browser. On an iPhone the
  // home-screen app has its own storage (it wouldn't know this phone is paired), so the
  // page's address first gets a one-time link that hands the pairing over to it.
  import { EllipsisVertical, Share, SquarePlus, X } from "@lucide/svelte";
  import { remote } from "./app.svelte";
  import { isIOS, isStandalone } from "./client";

  const ios = isIOS();
  const android = /Android/.test(navigator.userAgent);
  const standalone = isStandalone();

  let handoff = $state<"none" | "ready" | "failed">("none");

  $effect(() => {
    if (!remote.helpOpen || !ios || standalone || handoff === "ready") return;
    remote.handoff().then((secret) => {
      if (!secret) {
        handoff = "failed";
        return;
      }
      // What "Add to Home Screen" saves is this address.
      history.replaceState(history.state, "", `${location.pathname}?handoff=${secret}`);
      handoff = "ready";
    });
  });

  function close() {
    remote.helpOpen = false;
  }
</script>

{#if remote.helpOpen}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="backdrop" onclick={(e) => e.target === e.currentTarget && close()}>
    <div class="card" role="dialog" aria-modal="true" aria-labelledby="install-title">
      <header>
        <h2 id="install-title">Add to your home screen</h2>
        <button class="close" aria-label="Close" onclick={close}><X size={20} /></button>
      </header>

      {#if standalone}
        <p>You're already using the remote from your home screen.</p>
      {:else if ios}
        <p>The remote then opens full-screen, like an app.</p>
        <ol>
          <li>
            <span class="icon"><Share size={18} /></span>
            <span>Tap <strong>Share</strong> in Safari's toolbar (at the bottom of the screen, or the top on an iPad).</span>
          </li>
          <li>
            <span class="icon"><SquarePlus size={18} /></span>
            <span>Scroll down and tap <strong>Add to Home Screen</strong>, then <strong>Add</strong>.</span>
          </li>
          <li>
            <span class="icon"><img src="/remote-icon-192.png" alt="" width="18" height="18" /></span>
            <span>Open <strong>Remote</strong> from your home screen.</span>
          </li>
        </ol>
        {#if handoff === "ready"}
          <p class="note">
            It'll already be paired, as long as you open it within 30 minutes. After that, use the home-screen app rather
            than this Safari tab.
          </p>
        {:else if handoff === "failed"}
          <p class="note">The first time you open it, it'll ask for a pairing code again.</p>
        {/if}
      {:else if android}
        <p>The remote then opens full-screen, like an app.</p>
        <ol>
          <li>
            <span class="icon"><EllipsisVertical size={18} /></span>
            <span>Tap the <strong>⋮</strong> menu at the top right of Chrome.</span>
          </li>
          <li>
            <span class="icon"><SquarePlus size={18} /></span>
            <span>Tap <strong>Add to Home screen</strong> (or <strong>Install app</strong>), then <strong>Add</strong>.</span>
          </li>
          <li>
            <span class="icon"><img src="/remote-icon-192.png" alt="" width="18" height="18" /></span>
            <span>Open <strong>Remote</strong> from your home screen.</span>
          </li>
        </ol>
      {:else}
        <p>Use your browser's menu to add this page to your home screen, then open it from there.</p>
      {/if}
      <button class="btn-primary done" onclick={close}>Got it</button>
    </div>
  </div>
{/if}

<style>
  .backdrop {
    position: absolute;
    inset: 0;
    z-index: 40;
    display: flex;
    align-items: flex-end;
    background: rgb(0 0 0 / 0.55);
  }
  .card {
    width: 100%;
    padding: 20px 20px calc(20px + env(safe-area-inset-bottom));
    background: var(--modal-bg);
    border-top: 1px solid var(--line-strong);
    border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2 {
    margin: 0;
    font-size: 20px;
    font-weight: var(--weight-display);
  }
  .close {
    display: grid;
    place-items: center;
    width: 40px;
    height: 40px;
    color: var(--muted);
  }
  p {
    margin: 8px 0 0;
    color: var(--muted);
    line-height: 1.5;
  }
  ol {
    list-style: none;
    margin: 16px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  li {
    display: flex;
    align-items: flex-start;
    gap: 12px;
    line-height: 1.45;
  }
  .icon {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 8px;
    color: var(--text);
    background: var(--surface-3);
  }
  .icon img {
    border-radius: 4px;
  }
  .note {
    margin-top: 16px;
    font-size: 13px;
  }
  .done {
    width: 100%;
    height: 46px;
    margin-top: 20px;
  }
</style>
