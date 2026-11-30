<script lang="ts">
  // Settings → Phone remote, below its on/off switch: where to open the remote, pairing a
  // phone (QR code or 4-digit code), and the phones paired so far.
  import { Check, QrCode, Smartphone, Trash2 } from "@lucide/svelte";
  import Modal from "./Modal.svelte";
  import {
    onRemotePaired,
    onRemotePairing,
    onRemoteStatus,
    remoteDevices,
    remoteForget,
    remotePairStart,
    remotePairStop,
    remoteStatus,
    type PairInfo,
    type RemoteDevice,
    type RemoteStatus,
  } from "$lib/ipc";
  import { toasts } from "$lib/stores/toast.svelte";

  let status = $state<RemoteStatus | null>(null);
  let devices = $state<RemoteDevice[]>([]);

  // ---- pairing dialog
  let open = $state(false);
  let info = $state<PairInfo | null>(null);
  let stopped = $state(false); // too many wrong codes
  let paired = $state<string | null>(null);
  let expiresAt = 0;
  let left = $state(0);

  const loadDevices = () =>
    remoteDevices()
      .then((d) => (devices = d))
      .catch(() => {});

  $effect(() => {
    remoteStatus().then((s) => (status = s)).catch(() => {});
    loadDevices();
    const stops = [
      onRemoteStatus((s) => (status = s)),
      onRemotePairing((p) => {
        if (p) show(p);
        else stopped = true;
      }),
      onRemotePaired(({ name }) => {
        paired = name;
        loadDevices();
      }),
    ];
    return () => stops.forEach((p) => p.then((u) => u()));
  });

  function show(p: PairInfo) {
    info = p;
    expiresAt = Date.now() + p.expiresInSecs * 1000;
    left = p.expiresInSecs;
  }

  async function startPairing() {
    stopped = false;
    paired = null;
    try {
      show(await remotePairStart());
      open = true;
    } catch (e) {
      toasts.error(String(e));
    }
  }

  function close() {
    open = false;
    info = null;
    remotePairStop().catch(() => {});
  }

  // Count down, and swap in a fresh code when this one runs out.
  $effect(() => {
    if (!open || paired || stopped) return;
    const id = setInterval(() => {
      left = Math.max(0, Math.round((expiresAt - Date.now()) / 1000));
      if (left === 0) remotePairStart().then(show).catch(() => {});
    }, 1000);
    return () => clearInterval(id);
  });

  async function forget(d: RemoteDevice) {
    try {
      await remoteForget(d.id);
      devices = devices.filter((x) => x.id !== d.id);
      toasts.show(`Removed ${d.name}`);
    } catch (e) {
      toasts.error(`Couldn't remove ${d.name}: ${e}`);
    }
  }

  function ago(secs: number): string {
    const s = Math.max(0, Date.now() / 1000 - secs);
    if (s < 90) return "just now";
    if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
    if (s < 36 * 3600) return `${Math.round(s / 3600)} hours ago`;
    return new Date(secs * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  }
  const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
</script>

<div class="remote">
  {#if status?.error}
    <p class="note error" role="alert">{status.error} Close it, then turn Phone remote off and on again.</p>
  {:else if status?.running}
    <p class="note">
      On your phone, open <span class="address">{status.address}</span> while it's on the same Wi-Fi as this PC.
      The first time, Windows asks whether to let the app use your network: allow it on private networks.
    </p>
  {:else}
    <p class="note">Starting…</p>
  {/if}

  <div class="actions">
    <button class="modal-pill" onclick={startPairing} disabled={!status?.running}><QrCode size={15} /> Pair a phone</button>
  </div>

  {#if devices.length}
    <ul class="devices" aria-label="Paired phones">
      {#each devices as d (d.id)}
        <li>
          <Smartphone size={18} />
          <span class="text">
            <span class="name">{d.name}</span>
            <span class="when">Paired {ago(d.pairedAt)} · last used {ago(d.lastSeen)}</span>
          </span>
          <button class="modal-pill" onclick={() => forget(d)} aria-label="Remove {d.name}"><Trash2 size={14} /> Remove</button>
        </li>
      {/each}
    </ul>
  {/if}
  <p class="note small">
    Tip: if your router gives this PC a new address, phones need pairing again. A fixed (reserved) address for this PC
    in your router's settings avoids that.
  </p>
</div>

{#if open}
  <Modal label="Pair a phone" width={460} onclose={close}>
    <div class="body">
      <h2>Pair a phone</h2>
      {#if paired}
        <div class="done" role="status">
          <span class="tick"><Check size={28} /></span>
          <p><strong>{paired}</strong> is paired. Add the page to its home screen to open the remote like an app.</p>
        </div>
        <footer><button class="btn-primary" onclick={close}>Done</button></footer>
      {:else if stopped}
        <p class="message" role="alert">Too many wrong codes were typed, so pairing stopped.</p>
        <footer>
          <button class="btn-ghost" onclick={close}>Close</button>
          <button class="btn-primary" onclick={startPairing}>Try again</button>
        </footer>
      {:else if info}
        <p class="message">Scan this with your phone's camera:</p>
        <div class="qr">{@html info.qrSvg}</div>
        <p class="message">
          Or open <span class="address">{info.address}</span> on your phone and type this code:
        </p>
        <div class="code" aria-label="Pairing code {info.code.split('').join(' ')}">{info.code}</div>
        <p class="expires">New code in {mmss(left)}</p>
      {/if}
    </div>
  </Modal>
{/if}

<style>
  .remote {
    padding-bottom: 8px;
  }
  .note {
    margin: 4px 0 10px;
    max-width: 640px;
    color: var(--muted);
    font-size: 13px;
  }
  .note.small {
    font-size: 12px;
    color: var(--faint);
  }
  .error {
    color: var(--accent-hover);
  }
  .address {
    color: var(--text);
    font-weight: 600;
    user-select: text;
  }
  .actions {
    display: flex;
    gap: 10px;
    padding: 4px 0 12px;
  }
  .actions .modal-pill:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .devices {
    list-style: none;
    margin: 0 0 12px;
    padding: 0;
    max-width: 640px;
  }
  .devices li {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 10px 0;
    border-top: 1px solid var(--line);
    color: var(--muted);
  }
  .devices .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .devices .name {
    color: var(--text);
    font-weight: 500;
  }
  .devices .when {
    font-size: 12px;
  }

  .body {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 14px;
    padding: 24px;
    text-align: center;
  }
  h2 {
    align-self: flex-start;
    margin: 4px 0 0;
    font-size: 22px;
    font-weight: var(--weight-display);
    letter-spacing: -0.02em;
  }
  .message {
    margin: 0;
    color: var(--muted);
  }
  .qr {
    width: 220px;
    height: 220px;
    padding: 10px;
    background: #fff;
    border-radius: var(--radius);
  }
  .qr :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  .code {
    font-size: 40px;
    font-weight: 700;
    letter-spacing: 0.3em;
    padding-left: 0.3em;
    font-variant-numeric: tabular-nums;
    user-select: text;
  }
  .expires {
    margin: -6px 0 0;
    font-size: 12px;
    color: var(--faint);
    font-variant-numeric: tabular-nums;
  }
  .done {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
  }
  .done p {
    margin: 0;
    color: var(--muted);
  }
  .done strong {
    color: var(--text);
  }
  .tick {
    display: grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 50%;
    color: var(--accent-ink);
    background: var(--accent);
  }
  footer {
    align-self: stretch;
    display: flex;
    justify-content: flex-end;
    gap: 10px;
  }
</style>
