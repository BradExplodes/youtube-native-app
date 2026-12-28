// Typed wrappers around the Rust commands in src-tauri/src/player.rs.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Playback {
  videoId: string | null;
  title: string;
  artist: string;
  /** The main artist's channel (UC…), when the player links one. */
  artistId?: string | null;
  album: string;
  artwork: string | null;
  playing: boolean;
  position: number; // seconds
  duration: number; // seconds
  volume: number; // 0-100
  muted: boolean;
  quality: string | null; // decoded video size, or "audio only"
  rate: number; // playback speed, 1 = normal
  repeat: RepeatMode;
  shuffle: boolean;
}

export type RepeatMode = "NONE" | "ALL" | "ONE";

export interface QueueItem {
  videoId: string;
  title: string;
  artist: string;
  duration: string;
  thumbnail: string | null;
  /** The track playing now. */
  current: boolean;
  /** Added by YouTube Music's autoplay rather than by you. */
  autoplay: boolean;
}

export interface Snapshot {
  loggedIn: boolean | null;
  playback: Playback | null;
  queue: { items: QueueItem[] } | null;
}

export type PlayerCommand =
  | { action: "play" | "pause" | "toggle" | "next" | "previous" }
  | { action: "seek"; seconds: number }
  | { action: "volume"; value: number }
  | { action: "rate"; value: number }
  | { action: "repeat"; mode: RepeatMode }
  | { action: "shuffle"; on: boolean }
  | { action: "load"; videoId?: string; playlistId?: string }
  /** Play a list of our own (a mix): the first song now, the rest queued after it. */
  | { action: "loadList"; videoIds: string[] }
  | { action: "queueJump"; index: number; videoId: string }
  /** Move the track at `from` to where `to` is (both positions in the queue). */
  | { action: "queueMove"; from: number; to: number; videoId: string };

export const playerStatus = () => invoke<Snapshot>("player_status");
export const showLogin = () => invoke<void>("player_show_login");
/** Detail for the log: the terminal running `pnpm tauri dev`, and the log file when
 *  verbose logging is on in Settings. */
let verbose = false;
export const setVerboseLogging = (on: boolean) => (verbose = on);
export function devLog(message: string) {
  if (import.meta.env.DEV || verbose) invoke("dev_log", { message }).catch(() => {});
}

/** Errors and warnings always go to the log file (and the dev terminal). */
export function logError(message: string) {
  invoke("ui_log", { level: "error", message }).catch(() => {});
}
export function logWarn(message: string) {
  invoke("ui_log", { level: "warn", message }).catch(() => {});
}

// ------------------------------------------------------------------ settings

/** Settings kept by the app itself (src-tauri/src/settings.rs). */
export interface AppSettings {
  discordPresence: boolean;
  audioOnly: boolean;
  hardwareAcceleration: boolean;
  verboseLogs: boolean;
  checkForUpdates: boolean;
  phoneRemote: boolean;
}

export interface AppInfo {
  name: string;
  version: string;
  tauri: string;
  webview: string;
  os: string;
  logDir: string;
  dataDir: string;
  debug: boolean;
}

export const settingsGet = () => invoke<AppSettings>("settings_get");
export const settingsSet = (patch: Partial<AppSettings>) => invoke<AppSettings>("settings_set", { patch });
export const appInfo = () => invoke<AppInfo>("app_info");
export const openLogFolder = () => invoke<void>("open_log_folder");

export const playerCmd = (cmd: PlayerCommand) =>
  invoke<void>("player_cmd", { cmd }).catch((e) => {
    devLog(`player_cmd ${cmd.action} failed: ${e}`);
    throw e;
  });

export const onAuth = (fn: (loggedIn: boolean) => void): Promise<UnlistenFn> =>
  listen<boolean>("player://auth", (e) => fn(e.payload));

/** The sign-in window was closed by hand, before signing in finished. */
export const onLoginClosed = (fn: () => void): Promise<UnlistenFn> => listen("player://login-closed", () => fn());

export const onPlayback = (fn: (p: Playback) => void): Promise<UnlistenFn> =>
  listen<Playback>("player://playback", (e) => fn(e.payload));

export const onQueue = (fn: (items: QueueItem[]) => void): Promise<UnlistenFn> =>
  listen<{ items: QueueItem[] }>("player://queue", (e) => fn(e.payload.items ?? []));

// ------------------------------------------------------------------ phone remote

/** The phone remote's server (src-tauri/src/remote.rs). */
export interface RemoteStatus {
  running: boolean;
  /** Why it couldn't start. */
  error: string | null;
  /** What a phone opens, e.g. http://192.168.1.20:47820/remote */
  address: string;
}

/** An open pairing: shown in the "Pair a phone" dialog. */
export interface PairInfo {
  address: string;
  code: string;
  /** The QR code as SVG markup, made by the app. */
  qrSvg: string;
  expiresInSecs: number;
}

export interface RemoteDevice {
  id: string;
  name: string;
  /** Seconds since 1970. */
  pairedAt: number;
  lastSeen: number;
}

export const remoteStatus = () => invoke<RemoteStatus>("remote_status");
export const remotePairStart = () => invoke<PairInfo>("remote_pair_start");
export const remotePairStop = () => invoke<void>("remote_pair_stop");
export const remoteDevices = () => invoke<RemoteDevice[]>("remote_devices");
export const remoteForget = (id: string) => invoke<void>("remote_forget", { id });

export const onRemoteStatus = (fn: (s: RemoteStatus) => void): Promise<UnlistenFn> =>
  listen<RemoteStatus>("remote://status", (e) => fn(e.payload));
/** A new code after too many wrong tries, or null when pairing stopped because of them. */
export const onRemotePairing = (fn: (p: PairInfo | null) => void): Promise<UnlistenFn> =>
  listen<PairInfo | null>("remote://pairing", (e) => fn(e.payload));
export const onRemotePaired = (fn: (p: { name: string }) => void): Promise<UnlistenFn> =>
  listen<{ name: string }>("remote://paired", (e) => fn(e.payload));
