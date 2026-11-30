// The phone remote's state: the connection to the PC, what's playing, and where you are
// (a stack of pages per tab, with the now-playing sheet over the top).
import type { Playback, QueueItem } from "$lib/ipc";
import type { BrowseRequest, Raw } from "$lib/ytm/api";
import type { Tile, Track } from "$lib/ytm/types";
import { connect, isStandalone, loadToken, saveToken, type Connection, type Handlers, type RemoteCommand, type RemoteEvent } from "./client";

export type Tab = "home" | "search" | "library";

export type Page =
  | { kind: "home" }
  | { kind: "search" }
  | { kind: "library" }
  /** Liked Songs, a playlist, an album, or your library's songs by an artist (MPLA…). */
  | { kind: "list"; browseId: string }
  | { kind: "artist"; browseId: string }
  /** A page of shelves: the charts, new releases, a genre… */
  | { kind: "shelves"; browseId: string; params?: string }
  /** The remote's own settings, from Home. */
  | { kind: "settings" };

type Entry = { page: Page; scroll: number };

/** Development only: the dev server's pretend player stands in for the PC. (Checked
 *  when needed: the pretend app is set up after this module loads.) */
const fake = () => import.meta.env.DEV && "__TAURI_INTERNALS__" in window;

const ROOT: Record<Tab, Page> = { home: { kind: "home" }, search: { kind: "search" }, library: { kind: "library" } };

class RemoteApp {
  stage = $state<"loading" | "pair" | "ready">("loading");
  pairError = $state("");

  connected = $state(false);
  everConnected = $state(false);
  loggedIn = $state<boolean | null>(null);
  playback = $state<Playback | null>(null);
  queue = $state<QueueItem[]>([]);
  /** When `playback` arrived (performance.now()), to move the clock on between updates. */
  receivedAt = $state(0);

  tab = $state<Tab>("home");
  stacks = $state<Record<Tab, Entry[]>>({
    home: [{ page: ROOT.home, scroll: 0 }],
    search: [{ page: ROOT.search, scroll: 0 }],
    library: [{ page: ROOT.library, scroll: 0 }],
  });
  /** The now-playing sheet, over whatever page you were on. */
  playerOpen = $state(false);
  /** "How to add to your home screen". */
  helpOpen = $state(false);
  notice = $state("");

  private conn: Connection | null = null;
  /** Settles once `conn` is set, so pages opened at startup can wait for it. */
  private markConnected: () => void = () => {};
  private connectedOnce = new Promise<void>((resolve) => (this.markConnected = resolve));
  private noticeTimer: ReturnType<typeof setTimeout> | undefined;
  /** Pages already loaded, so going back shows them at once. */
  private cache = new Map<string, unknown>();

  get entry(): Entry {
    const s = this.stacks[this.tab];
    return s[s.length - 1];
  }
  get page(): Page {
    return this.entry.page;
  }
  get canGoBack() {
    return this.stacks[this.tab].length > 1;
  }

  // ---- connection

  async start(token: string | null) {
    this.stage = "ready";
    const handlers: Handlers = {
      onEvent: (e) => this.onEvent(e),
      onConnected: (up) => {
        this.connected = up;
        if (up) this.everConnected = true;
      },
      onUnpaired: () => {
        this.conn?.close();
        this.conn = null;
        saveToken(null);
        this.pairError = "This phone isn't paired with your PC any more. Pair it again.";
        this.stage = "pair";
      },
    };
    if (fake()) {
      const { fakeConnect } = await import("./fake");
      this.conn = fakeConnect(handlers);
    } else if (token) {
      this.conn = connect(token, handlers);
    }
    this.markConnected();
  }

  stop() {
    this.conn?.close();
    this.conn = null;
  }

  private first = true;
  private onEvent(e: RemoteEvent) {
    switch (e.kind) {
      case "snapshot":
        this.loggedIn = e.data.loggedIn;
        this.setPlayback(e.data.playback);
        this.queue = e.data.queue?.items ?? [];
        // A remote is mostly for what's playing: start there when something is.
        if (this.first && e.data.playback?.videoId) this.openPlayer();
        this.first = false;
        break;
      case "playback":
        this.setPlayback(e.data);
        break;
      case "queue":
        this.queue = e.data.items ?? [];
        break;
      case "auth":
        this.loggedIn = e.data;
        break;
    }
  }

  setPlayback(p: Playback | null) {
    this.receivedAt = performance.now();
    this.playback = p;
  }

  positionNow(at = performance.now()) {
    const p = this.playback;
    if (!p) return 0;
    // `at` can be from just before the latest update arrived: never go backwards.
    const pos = p.position + (p.playing ? (Math.max(0, at - this.receivedAt) / 1000) * (p.rate || 1) : 0);
    return p.duration ? Math.min(pos, p.duration) : pos;
  }

  say(text: string) {
    this.notice = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice = ""), 3500);
  }

  send(cmd: RemoteCommand) {
    this.conn?.command(cmd).catch((e) => this.say(e instanceof Error ? e.message : String(e)));
  }

  async browse(request: BrowseRequest): Promise<Raw> {
    await this.connectedOnce;
    if (!this.conn) throw new Error("Not connected to your PC.");
    return this.conn.browse(request);
  }

  /** Load and parse a page once; later visits get the same result straight away. */
  async cached<T>(key: string, load: () => Promise<T>): Promise<T> {
    if (this.cache.has(key)) return this.cache.get(key) as T;
    const value = await load();
    this.cache.set(key, value);
    return value;
  }
  peek<T>(key: string): T | undefined {
    return this.cache.get(key) as T | undefined;
  }
  forget(key: string) {
    this.cache.delete(key);
  }

  async handoff(): Promise<string | null> {
    try {
      return (await this.conn?.handoff()) ?? null;
    } catch {
      return null;
    }
  }

  // ---- playing

  /** A song, inside its list's playlist when there is one so the queue carries on through it. */
  playTrack(t: Track, playlistId?: string) {
    this.send(playlistId ? { action: "load", videoId: t.videoId, playlistId } : { action: "load", videoId: t.videoId });
    if (this.playback) this.playback = { ...this.playback, title: t.title, artist: t.artists.map((a) => a.name).join(", ") };
  }

  playList(playlistId: string) {
    this.send({ action: "load", playlistId });
  }

  /** A card or row: open its page, or play it. */
  openTile(t: Tile) {
    if (t.kind === "artist" && t.browseId) this.openArtist(t.browseId);
    else if ((t.kind === "album" || t.kind === "playlist") && t.browseId) this.go({ kind: "list", browseId: t.browseId });
    else if (t.videoId) this.send({ action: "load", videoId: t.videoId });
    else if (t.playlistId) this.playList(t.playlistId);
  }

  openArtist(id: string) {
    if (id.startsWith("UC")) this.go({ kind: "artist", browseId: id });
    else if (id.startsWith("MPLA")) this.go({ kind: "list", browseId: id });
  }

  openLink(link: { browseId: string; params?: string }) {
    const id = link.browseId;
    if (!link.params && (id.startsWith("UC") || id.startsWith("MPLA"))) this.openArtist(id);
    else if (!link.params && (id.startsWith("VL") || id.startsWith("MPRE"))) this.go({ kind: "list", browseId: id });
    else if (id === "FEmusic_home" && !link.params) this.showTab("home");
    else this.go({ kind: "shelves", browseId: id, ...(link.params ? { params: link.params } : {}) });
  }

  // ---- getting around
  // The phone's own Back (Android) closes the sheet or goes back a page: one spare
  // history entry is kept so Back lands here rather than leaving the remote.

  saveScroll(top: number) {
    this.entry.scroll = top;
  }

  go(page: Page) {
    this.playerOpen = false;
    this.stacks[this.tab].push({ page, scroll: 0 });
  }

  back() {
    if (this.playerOpen) this.playerOpen = false;
    else if (this.canGoBack) this.stacks[this.tab].pop();
  }

  showTab(tab: Tab) {
    this.playerOpen = false;
    if (this.tab === tab) {
      // The current tab again: back to its first page.
      this.stacks[tab] = [this.stacks[tab][0]];
      this.stacks[tab][0].scroll = 0;
    }
    this.tab = tab;
  }

  openPlayer() {
    this.playerOpen = true;
  }

  installHistoryTrap() {
    history.pushState({ remoteTrap: true }, "");
    const onPop = () => {
      if (this.playerOpen || this.helpOpen || this.canGoBack) {
        if (this.helpOpen) this.helpOpen = false;
        else this.back();
        history.pushState({ remoteTrap: true }, "");
      }
    };
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }
}

export const remote = new RemoteApp();

/** On first start: the QR code's secret, a home-screen handoff, or the saved token. */
export async function boot(pair: (by: { secret: string } | { code: string } | { handoff: string }) => Promise<void>) {
  const url = new URL(location.href);
  const secret = new URLSearchParams(url.hash.slice(1)).get("pair");
  const handoff = url.searchParams.get("handoff");
  // The QR secret goes out of the address bar (and history) straight away. A handoff
  // link stays in Safari's address bar until the home-screen app has used it.
  if (url.hash) history.replaceState(null, "", url.pathname + url.search);

  if (fake()) {
    if (url.searchParams.has("unpaired")) remote.stage = "pair";
    else remote.start(null);
    return;
  }
  const token = loadToken();
  if (secret) return pair({ secret });
  if (handoff && (isStandalone() || !token)) {
    history.replaceState(null, "", url.pathname);
    return pair({ handoff });
  }
  if (token) remote.start(token);
  else remote.stage = "pair";
}
