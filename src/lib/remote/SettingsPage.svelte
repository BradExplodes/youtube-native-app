<script lang="ts">
  // The phone remote's own settings (kept on this phone, not the PC).
  import { ChevronRight, Smartphone } from "@lucide/svelte";
  import { remote } from "./app.svelte";
  import { isStandalone } from "./client";
  import { lockScreen } from "./lockscreen.svelte";

  const standalone = isStandalone();
</script>

<h1 class="page-title">Settings</h1>

<section>
  <div class="setting">
    <div class="text">
      <div class="label" id="label-lock">Lock-screen controls <span class="beta">Beta</span></div>
      <div class="help" id="help-lock">
        {#if lockScreen.supported}
          Shows what's playing on your phone's lock screen, with play, pause and skip. It works by playing silence on
          this phone, so other sound on the phone is paused while it's on.
        {:else}
          This browser can't show controls on the lock screen.
        {/if}
      </div>
    </div>
    <button
      class="switch"
      class:on={lockScreen.enabled}
      role="switch"
      aria-checked={lockScreen.enabled}
      aria-labelledby="label-lock"
      aria-describedby="help-lock"
      disabled={!lockScreen.supported}
      onclick={() => lockScreen.set(!lockScreen.enabled)}
    >
      <span class="knob"></span>
    </button>
  </div>

  {#if !standalone}
    <button class="setting link" onclick={() => (remote.helpOpen = true)}>
      <Smartphone size={20} />
      <span class="text">
        <span class="label">Add to your home screen</span>
        <span class="help">Opens the remote full-screen, like an app.</span>
      </span>
      <ChevronRight size={20} />
    </button>
  {/if}
</section>

<style>
  section {
    margin: 0 16px;
    background: var(--surface-2);
    border-radius: var(--radius);
    overflow: hidden;
  }
  .setting {
    display: flex;
    align-items: center;
    gap: 14px;
    width: 100%;
    padding: 14px 16px;
    text-align: left;
  }
  .setting + .setting {
    border-top: 1px solid var(--line);
  }
  .setting.link {
    color: var(--muted);
  }
  .setting.link:active {
    background: var(--surface-3);
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .label {
    display: flex;
    align-items: center;
    gap: 8px;
    font-weight: 600;
    color: var(--text);
  }
  .help {
    font-size: 13px;
    line-height: 1.4;
    color: var(--muted);
  }
  .beta {
    padding: 1px 6px;
    font-size: 10px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--accent-hover);
    border: 1px solid currentColor;
    border-radius: 999px;
  }

  /* The same switch as the PC's Settings, sized for a finger. */
  .switch {
    position: relative;
    flex: none;
    width: 52px;
    height: 30px;
    border-radius: 999px;
    background: var(--surface-3);
    border: 1px solid var(--line-strong);
    transition: background 0.15s;
  }
  .knob {
    position: absolute;
    top: 3px;
    left: 3px;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: var(--muted);
    transition:
      transform 0.18s var(--ease),
      background 0.15s;
  }
  .switch.on {
    background: var(--accent);
    border-color: var(--accent);
  }
  .switch.on .knob {
    transform: translateX(22px);
    background: var(--accent-ink);
  }
  .switch:disabled {
    opacity: 0.5;
  }
</style>
