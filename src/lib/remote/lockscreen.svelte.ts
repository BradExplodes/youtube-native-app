// Lock-screen controls for the phone remote (experimental, off unless you turn them on).
//
// A phone only puts a web page's player on its lock screen while that page is itself
// playing sound. So this plays silence on a loop, fills the phone's "now playing" card
// in with what's playing on the PC, and passes the card's buttons on to the PC.
// The catch: the silence counts as this phone playing audio, so it pauses other sound on
// the phone. The phone may also stop it after a long time in the background.
import type { Playback } from "$lib/ipc";
import { sized } from "$lib/ytm/thumbs";
import { remote } from "./app.svelte";

const KEY = "ytmn.remote.lockScreen";

class LockScreen {
  /** Phones (and browsers) that have a "now playing" card for web pages. */
  readonly supported = typeof navigator !== "undefined" && "mediaSession" in navigator;
  enabled = $state(this.supported && readFlag());

  private audio: HTMLAudioElement | null = null;
  private url: string | null = null;
  /** Something else on the phone took the sound over: don't take it back by ourselves. */
  private interrupted = false;
  private pausing = false;
  private shown: { videoId: string | null; title: string; artwork: string | null } | null = null;
  private waitForTap: (() => void) | null = null;

  /** Turn on or off. Call it from a tap: phones only start sound from one. */
  set(on: boolean) {
    this.enabled = on;
    try {
      localStorage.setItem(KEY, on ? "on" : "off");
    } catch {
      // Not remembered.
    }
    if (on) this.start();
    else this.teardown();
  }

  /** At startup, when it was left on: sound can only start once you've tapped something. */
  resume() {
    if (!this.enabled || this.waitForTap) return;
    const once = () => {
      this.stopWaiting();
      this.start();
    };
    addEventListener("click", once, true);
    addEventListener("touchend", once, true);
    this.waitForTap = () => {
      removeEventListener("click", once, true);
      removeEventListener("touchend", once, true);
    };
  }

  private stopWaiting() {
    this.waitForTap?.();
    this.waitForTap = null;
  }

  private start() {
    this.stopWaiting();
    if (!this.audio) {
      this.url ??= URL.createObjectURL(silence());
      const audio = new Audio(this.url);
      audio.loop = true;
      audio.addEventListener("pause", () => {
        // Paused by the phone (a call, another app playing), not by us.
        if (!this.pausing && remote.playback?.playing) this.interrupted = true;
      });
      this.audio = audio;
      this.handlers(true);
    }
    this.interrupted = false;
    this.shown = null;
    // Started from this tap even if the PC is paused: later play()s are then allowed.
    this.play();
    this.sync(remote.playback);
  }

  private teardown() {
    this.stopWaiting();
    if (this.audio) {
      this.pause();
      this.audio.removeAttribute("src");
      this.audio.load();
      this.audio = null;
    }
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = null;
    this.shown = null;
    if (this.supported) {
      this.handlers(false);
      navigator.mediaSession.metadata = null;
      navigator.mediaSession.playbackState = "none";
    }
  }

  private play() {
    const audio = this.audio;
    audio?.play().catch((e: unknown) => {
      // A pause straight after is fine; "not allowed" means there's been no tap yet.
      if (!(e instanceof DOMException && e.name === "NotAllowedError") || this.audio !== audio) return;
      this.audio = null;
      this.handlers(false);
      this.resume();
    });
  }

  private pause() {
    if (!this.audio || this.audio.paused) return;
    this.pausing = true;
    this.audio.pause();
    this.pausing = false;
  }

  /** Bring the phone's card up to date with the PC. */
  sync(p: Playback | null) {
    if (!this.enabled || !this.audio) return;
    const session = navigator.mediaSession;
    if (!p?.videoId) {
      this.pause();
      session.metadata = null;
      session.playbackState = "none";
      this.shown = null;
      return;
    }

    if (this.shown?.videoId !== p.videoId || this.shown.title !== p.title || this.shown.artwork !== p.artwork) {
      this.shown = { videoId: p.videoId, title: p.title, artwork: p.artwork };
      session.metadata = new MediaMetadata({
        title: p.title,
        artist: p.artist,
        album: p.album,
        artwork: p.artwork
          ? [
              { src: sized(p.artwork, 256) ?? p.artwork, sizes: "256x256" },
              { src: sized(p.artwork, 544) ?? p.artwork, sizes: "544x544" },
            ]
          : [],
      });
    }

    // The card's play/pause button follows our (silent) sound, so that follows the PC.
    if (p.playing && !this.interrupted) {
      if (this.audio.paused) this.play();
    } else this.pause();
    session.playbackState = p.playing ? "playing" : "paused";

    try {
      if (p.duration > 0) {
        session.setPositionState({
          duration: p.duration,
          position: Math.min(remote.positionNow(), p.duration),
          playbackRate: p.rate || 1,
        });
      } else session.setPositionState();
    } catch {
      // Older phones: the card shows no progress bar.
    }
  }

  /** The card's buttons. Next/previous rather than ±10 s, as in a music app. */
  private handlers(on: boolean) {
    const session = navigator.mediaSession;
    const set = (action: MediaSessionAction, handler: MediaSessionActionHandler | null) => {
      try {
        session.setActionHandler(action, on ? handler : null);
      } catch {
        // Not a button this phone has.
      }
    };
    set("play", () => this.press(true));
    set("pause", () => this.press(false));
    set("stop", () => this.press(false));
    set("previoustrack", () => remote.send({ action: "previous" }));
    set("nexttrack", () => remote.send({ action: "next" }));
    set("seekto", (d) => {
      if (d.seekTime == null) return;
      const p = remote.playback;
      if (p) remote.setPlayback({ ...p, position: d.seekTime });
      remote.send({ action: "seek", seconds: d.seekTime });
      this.sync(remote.playback);
    });
  }

  private press(play: boolean) {
    this.interrupted = false;
    const p = remote.playback;
    if (p) remote.setPlayback({ ...p, position: remote.positionNow(), playing: play });
    remote.send({ action: play ? "play" : "pause" });
    this.sync(remote.playback);
  }
}

function readFlag() {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

/** 30 seconds of silence as a WAV file (8 kHz, 8-bit mono: 240 KB). Long enough that
 *  phones treat it as music rather than a sound effect. */
function silence(seconds = 30, rate = 8000): Blob {
  const samples = seconds * rate;
  const buf = new ArrayBuffer(44 + samples);
  const v = new DataView(buf);
  const text = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, "RIFF");
  v.setUint32(4, 36 + samples, true);
  text(8, "WAVE");
  text(12, "fmt ");
  v.setUint32(16, 16, true); // format chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate, true); // bytes per second
  v.setUint16(32, 1, true); // bytes per sample
  v.setUint16(34, 8, true); // bits per sample
  text(36, "data");
  v.setUint32(40, samples, true);
  new Uint8Array(buf, 44).fill(128); // 8-bit silence is the middle value
  return new Blob([buf], { type: "audio/wav" });
}

export const lockScreen = new LockScreen();
