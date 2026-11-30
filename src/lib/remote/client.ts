// The phone remote's side of the connection to the app on the PC (src-tauri/src/remote.rs).
// Runs in the phone's browser: plain fetch, no Tauri.
import type { Playback, QueueItem, Snapshot } from "$lib/ipc";
import type { BrowseRequest, Raw } from "$lib/ytm/api";

const TOKEN_KEY = "ytmn.remote.token";

/** The PC answered "this phone isn't paired" (or no longer is). */
export class Unpaired extends Error {}

export function loadToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

export function saveToken(token: string | null) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Private browsing: paired for this visit only.
  }
}

async function errorOf(res: Response): Promise<string> {
  try {
    return (await res.json()).error ?? `Error ${res.status}`;
  } catch {
    return `Error ${res.status}`;
  }
}

/** Swap the QR code's secret, or the 4-digit code, for this phone's own token.
 *  `previous`: this phone's old token, if it has one, so the PC replaces that pairing
 *  rather than listing the phone twice. */
export async function pair(
  by: { secret: string } | { code: string } | { handoff: string },
  previous?: string | null,
): Promise<string> {
  const res = await fetch("/api/pair", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(previous ? { authorization: `Bearer ${previous}` } : {}),
    },
    body: JSON.stringify({ ...by, name: deviceName() }),
  });
  if (!res.ok) throw new Error(await errorOf(res));
  const { token } = await res.json();
  saveToken(token);
  return token;
}

/** What this phone is, for the PC's list of paired phones. iPhones and iPads asking
 *  for desktop sites call themselves "Macintosh", so touch support tells them apart. */
export function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) {
    return Math.min(screen.width, screen.height) < 600 ? "iPhone" : "iPad";
  }
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows PC";
  return "Browser";
}

/** iPhone or iPad (whatever its browser claims to be). */
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** Opened from the home screen rather than in a browser tab. */
export const isStandalone = () =>
  matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

async function call(token: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const res = await fetch(path, {
    signal,
    method: body === undefined ? "GET" : "POST",
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) throw new Unpaired(await errorOf(res));
  if (!res.ok) throw new Error(await errorOf(res));
  return res;
}

export type RemoteCommand =
  | { action: "play" | "pause" | "toggle" | "next" | "previous" }
  | { action: "seek"; seconds: number }
  | { action: "volume"; value: number }
  | { action: "rate"; value: number }
  | { action: "repeat"; mode: Playback["repeat"] }
  | { action: "shuffle"; on: boolean }
  | { action: "load"; videoId?: string; playlistId?: string }
  | { action: "queueJump"; index: number; videoId: string };

export type RemoteEvent =
  | { kind: "snapshot"; data: Snapshot }
  | { kind: "playback"; data: Playback }
  | { kind: "queue"; data: { items: QueueItem[] } }
  | { kind: "auth"; data: boolean };

export interface Connection {
  command(cmd: RemoteCommand): Promise<void>;
  /** A YouTube Music page or search, raw (parse it with $lib/ytm). */
  browse(request: BrowseRequest): Promise<Raw>;
  /** A one-time link secret that lets the home-screen app take over this pairing. */
  handoff(): Promise<string>;
  close(): void;
}

export interface Handlers {
  onEvent(e: RemoteEvent): void;
  /** True once the live stream is up, false while it's reconnecting. */
  onConnected(up: boolean): void;
  onUnpaired(): void;
}

/** Connect to the PC: a live stream of player updates (reconnecting when it drops),
 *  plus commands and search. */
export function connect(token: string, h: Handlers): Connection {
  const abort = new AbortController();
  let closed = false;

  async function stream() {
    let delay = 1000;
    while (!closed) {
      try {
        const res = await call(token, "/api/events", undefined, abort.signal);
        const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
        h.onConnected(true);
        delay = 1000;
        let buffer = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          // Server-sent events: blocks separated by a blank line, data in `data:` lines.
          let end;
          while ((end = buffer.indexOf("\n\n")) >= 0) {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            const data = block
              .split("\n")
              .filter((l) => l.startsWith("data:"))
              .map((l) => l.slice(5).replace(/^ /, ""))
              .join("\n");
            if (data) {
              try {
                h.onEvent(JSON.parse(data));
              } catch {
                // Not JSON: ignore.
              }
            }
          }
        }
      } catch (e) {
        if (e instanceof Unpaired) {
          h.onUnpaired();
          return;
        }
      }
      if (closed) return;
      h.onConnected(false);
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(delay * 2, 10_000);
    }
  }

  stream();

  const guard = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (e instanceof Unpaired) h.onUnpaired();
      throw e;
    }
  };

  return {
    command: async (cmd) => {
      await guard(call(token, "/api/cmd", cmd));
    },
    browse: async (request) => (await guard(call(token, "/api/browse", request))).json(),
    handoff: async () => (await (await guard(call(token, "/api/handoff", {}))).json()).secret,
    close() {
      closed = true;
      abort.abort();
    },
  };
}
