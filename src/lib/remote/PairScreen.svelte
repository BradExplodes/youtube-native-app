<script lang="ts">
  // Not paired yet (or no longer): type the 4-digit code the PC shows.
  interface Props {
    busy: boolean;
    error: string;
    onpair: (code: string) => void;
  }
  let { busy, error, onpair }: Props = $props();

  let code = $state("");
  $effect(() => {
    if (error) code = "";
  });

  function onInput(e: Event) {
    code = (e.currentTarget as HTMLInputElement).value.replace(/\D/g, "").slice(0, 4);
    if (code.length === 4 && !busy) onpair(code);
  }
</script>

<div class="pair">
  <img src="/remote-icon-192.png" alt="" width="72" height="72" />
  <h1>Pair with your PC</h1>
  <p>
    On your PC, open <strong>Settings → Phone remote → Pair a phone</strong>. Scan the QR code it shows with your
    camera, or type the 4-digit code here.
  </p>
  <input
    class="code"
    type="text"
    inputmode="numeric"
    autocomplete="one-time-code"
    pattern="[0-9]*"
    maxlength="4"
    placeholder="····"
    aria-label="4-digit code"
    value={code}
    oninput={onInput}
    disabled={busy}
  />
  {#if busy}
    <p class="muted">Pairing…</p>
  {:else if error}
    <p class="error" role="alert">{error}</p>
  {/if}
  <p class="muted small">Your phone and PC need to be on the same Wi-Fi.</p>
</div>

<style>
  .pair {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 24px;
    text-align: center;
  }
  h1 {
    margin: 8px 0 0;
    font-size: 24px;
    font-weight: var(--weight-display);
  }
  p {
    margin: 0;
    max-width: 34ch;
    line-height: 1.5;
  }
  img {
    border-radius: 18px;
  }
  .muted {
    color: var(--muted);
  }
  .small {
    font-size: 13px;
  }
  .error {
    color: var(--accent-hover);
  }
  .code {
    width: 7.5ch;
    margin: 12px 0 4px;
    padding: 10px 0 10px 0.45em;
    font: inherit;
    font-size: 36px;
    font-weight: 700;
    letter-spacing: 0.45em;
    text-align: center;
    color: var(--text);
    background: var(--surface-2);
    border: 1px solid var(--line-strong);
    border-radius: var(--radius);
    user-select: text;
  }
  .code::placeholder {
    color: var(--faint);
  }
  .code:focus {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
</style>
