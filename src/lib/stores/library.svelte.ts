// Your library (playlists, albums, artists) and the track-list pages you open.
// Keep only recent views in memory. Playlists also have a saved copy on disk.
import { Recent } from "$lib/cache";
import { untrack } from "svelte";
import { invoke } from "@tauri-apps/api/core";
import { logWarn } from "$lib/ipc";
import { BROWSE, browseRaw } from "$lib/ytm/api";
import {
  parseLibraryAlbums,
  parseLibraryAlbumsContinuation,
  parseLibraryArtists,
  parseLibraryArtistsContinuation,
  parseLibraryPlaylists,
  parseLibraryPlaylistsContinuation,
  parseTrackContinuation,
  parseTrackListPage,
} from "$lib/ytm/parse";
import { parseArtistPage } from "$lib/ytm/search";
import { EXPLORE_LINKS, SHELF_PAGES, parseShelfContinuation, parseShelfPage } from "$lib/ytm/shelves";
import { encodeRows, softMerge, songCount } from "$lib/ytm/trackIndex";
import { likes } from "$lib/stores/likes.svelte";
import { nav, notFound } from "$lib/stores/nav.svelte";
import { ui } from "$lib/stores/ui.svelte";
import type { ArtistPage, BrowseLink, Card, Chip, LibraryArtist, Shelf, Track, TrackListPage } from "$lib/ytm/types";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Page titles by browse id, filled in as pages load: for tab titles. (Tabs can't
 *  read the page stores directly: the store would be created inside the tab's own
 *  update, and Svelte doesn't track state created that way.) */
export const titles = $state<Record<string, string>>({});

/** A list that loads its first batch, then follows continuation tokens to the end. */
class Collection<T> {
  items = $state.raw<T[]>([]);
  loading = $state(false);
  loaded = $state(false);
  error = $state<string | null>(null);

  constructor(
    private browseId: string,
    private first: (raw: unknown) => { items: T[]; continuation?: string },
    private next: (raw: unknown) => { items: T[]; continuation?: string },
  ) {}

  async load() {
    if (this.loading || this.loaded) return;
    this.loading = true;
    this.error = null;
    try {
      let batch = this.first(await browseRaw({ browseId: this.browseId }));
      this.items = batch.items;
      // Libraries are small (a few pages at most), so just fetch the rest.
      for (let i = 0; batch.continuation && i < 50; i++) {
        batch = this.next(await browseRaw({ continuation: batch.continuation }));
        this.items = [...this.items, ...batch.items];
      }
      this.loaded = true;
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
    }
  }

  /** Fetch it all again (after you change it), keeping the old list on screen meanwhile. */
  async reload() {
    if (this.loading) return;
    this.loaded = false;
    await this.load();
  }
}

/** Lists we keep a saved copy of: playlists and Liked Songs (not albums or artists). */
const indexed = (browseId: string) => browseId.startsWith("VL");
/** Coming back to a list checks it for changes at most this often. */
const RECHECK_MS = 30_000;
/** 20,000 songs: far past YouTube Music's 5,000-song playlist limit (Liked Songs has none). */
const MAX_BATCHES = 200;
/** Bumped when the saved format changes, so old copies are ignored. */
const INDEX_VERSION = 2;
const PAGE_SIZE = 200;

/** A list's saved copy, as kept on disk (index.rs). */
interface SavedList {
  total: number;
  revision: string;
  v: number;
  info: TrackListPage;
  tracks: Track[];
  /** YouTube Music's song count when the copy was last in step with it. */
  count?: number;
}

/** The page's details without its rows (they're kept in `tracks`). */
const detailsOf = (page: TrackListPage): TrackListPage => ({ ...page, tracks: [], continuation: undefined });

/**
 * One open track list.
 *
 * Playlists and Liked Songs keep a saved copy on disk, shown (and searchable) as soon
 * as the list opens. The first time a list is opened in a session it's downloaded in
 * full (a "hard" refresh) and the copy replaced; after that, opening it again only
 * fetches the first batch (a "soft" refresh), which is enough to pick up songs added
 * at the top, and falls back to a full download when it isn't. Nothing is checked in
 * the background: only lists you open, when you open them.
 *
 * Other lists (albums, a library artist's songs) load the first batch, then more as
 * you scroll.
 */
export class TrackPage {
  info = $state.raw<TrackListPage | null>(null);
  tracks = $state.raw<Track[]>([]);
  loading = $state(false);
  error = $state<string | null>(null);
  private continuation = $state<string | undefined>(undefined);

  // ---- saved copy (indexed lists only)
  private readonly indexed: boolean;
  /** Reading the first page from disk. */
  private restoring: Promise<void> | null = null;
  /** The refresh under way. */
  private sync: Promise<void> | null = null;
  /** Another refresh asked for while one was under way: run it after. */
  private again: "soft" | "hard" | null = null;
  /** Downloaded in full this session. */
  private fresh = false;
  /** YouTube Music's song count when `tracks` was last in step with it. */
  private count: number | undefined;
  private checkedAt = 0;
  /** Changes made here (removed or moved rows), to notice ones made mid-refresh. */
  private edits = 0;
  // Only an unchanged snapshot can be searched or paged from disk.
  snapshot = $state.raw<SavedList | null>(null);
  private offset = $state(0);
  private reading: Promise<void> | null = null;
  private removals: ((track: Track) => boolean)[] = [];
  private writing: Promise<void> | null = null;
  private discarded = false;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  /** Waiting for something to show (the first batch of a list with no saved copy). */
  private waiting: (() => void)[] = [];

  constructor(readonly browseId: string) {
    this.indexed = indexed(browseId);
  }

  get hasMore() {
    return !!this.continuation || this.offset > 0;
  }

  get busy() {
    return !!this.reading || !!this.writing || this.loading || !!this.sync || !!this.saveTimer || !!this.restoring;
  }

  private get isLiked() {
    return this.browseId === BROWSE.likedSongs;
  }

  /** Show the list (called each time it's opened). Resolves once there's something to
   *  show; a saved list carries on refreshing in the background. */
  async load() {
    if (!this.indexed) {
      if (this.loading || this.info) return;
      return this.fetchFirst();
    }
    if (!this.info) await (this.restoring ??= this.restore().finally(() => { this.restoring = null; }));
    const sync = this.update();
    if (!this.info && sync) await new Promise<void>((done) => this.waiting.push(done));
  }

  /** Check the list again (after changing it here): just the top, unless `hard`. A list
   *  that was never opened is left alone. */
  async refresh(hard = false) {
    if (!this.indexed) {
      if (!this.info) return; // never opened: it loads fresh when it is
      return this.fetchFirst();
    }
    if (!this.info && !this.sync) return;
    await this.update(true, hard);
  }

  /** Start a refresh if one is due. Returns the one under way, if any. */
  private update(force = false, hard = false): Promise<void> | null {
    if (this.sync) {
      if (hard || force) this.again = hard || this.again === "hard" ? "hard" : "soft";
      return this.sync;
    }
    hard ||= !this.fresh;
    if (!hard && !force && Date.now() - this.checkedAt < RECHECK_MS) return null;
    this.sync = this.run(hard).finally(() => {
      this.sync = null;
      library.trim();
      this.showWaiting();
    });
    return this.sync;
  }

  private async run(hard: boolean) {
    this.loading = true;
    this.error = null;
    this.again = null;
    try {
      // A change made here while fetching may or may not be in what came back: if one
      // was, go again (a few times at most).
      for (let pass = 0; pass < 4; pass++) {
        const edits = this.edits;
        const first = parseTrackListPage(await browseRaw({ browseId: this.browseId }));
        this.showDetails(first);
        const count = songCount(first.secondSubtitle);
        const merged = hard || this.offset ? null : softMerge(this.tracks, this.count, first.tracks, count, !!first.continuation);
        if (merged) {
          if (merged !== this.tracks) {
            this.snapshot = null;
            this.tracks = merged;
          }
          this.continuation = undefined;
          likes.note(first.tracks, this.isLiked);
        } else {
          await this.download(first);
          this.fresh = true;
        }
        if (this.edits !== edits) continue;
        this.count = count;
        this.checkedAt = Date.now();
        this.save();
        if (!this.again) break;
        hard = this.again === "hard";
        this.again = null;
      }
    } catch (e) {
      this.error = message(e);
      // Deleted elsewhere: drop it (the open tab goes back Home) and its saved copy.
      if (notFound(this.error)) {
        this.info = null;
        this.snapshot = null;
        this.offset = 0;
        this.tracks = [];
        this.fresh = false;
        this.count = undefined;
        invoke("index_forget", { browseId: this.browseId }).catch(() => {});
      }
    } finally {
      this.loading = false;
    }
  }

  /** Download the whole list, starting from its first batch. With a saved copy on
   *  screen it's swapped for the new one at the end; with none, rows show as they come. */
  private async download(first: TrackListPage) {
    const swap = this.tracks.length > 0 && !this.continuation;
    let rows = first.tracks;
    let token = first.continuation;
    likes.note(first.tracks, this.isLiked);
    if (!swap) {
      this.tracks = first.tracks;
      this.continuation = token;
      this.showWaiting();
    }
    for (let i = 0; token && i < MAX_BATCHES; i++) {
      const batch = parseTrackContinuation(await browseRaw({ continuation: token }), first.byline);
      if (swap) rows.push(...batch.tracks);
      else rows = rows.concat(batch.tracks);
      likes.note(batch.tracks, this.isLiked);
      token = batch.continuation;
      if (!swap) {
        this.tracks = rows;
        this.continuation = token;
      }
    }
    this.offset = 0;
    this.removals = [];
    this.snapshot = null;
    this.tracks = rows;
    this.continuation = token;
  }

  private showDetails(page: TrackListPage) {
    this.info = detailsOf(page);
    if (page.title) titles[this.browseId] = page.title;
  }

  private showWaiting() {
    for (const done of this.waiting.splice(0)) done();
  }

  private async read(start: number, words: string[] = []) {
    const text = await invoke<string | null>("index_get", { browseId: this.browseId, start, words });
    if (!text) return null;
    const [header, ...rows] = text.split("\n");
    const saved = JSON.parse(header) as SavedList;
    if (saved.v === 1 && Array.isArray(saved.tracks)) return saved;
    if (saved.v !== INDEX_VERSION || !saved.info || !Number.isSafeInteger(saved.total)) return null;
    saved.tracks = rows.map((row) => JSON.parse(row) as Track);
    return saved;
  }

  private async restore() {
    try {
      const saved = await this.read(0);
      if (!saved?.info || this.info) return;
      this.showDetails(saved.info);
      this.tracks = saved.tracks;
      this.count = saved.count;
      if (saved.v === INDEX_VERSION) {
        this.snapshot = saved;
        if (saved.total > saved.tracks.length) this.offset = saved.tracks.length;
      }
      likes.note(saved.tracks, this.isLiked);
    } catch (e) {
      logWarn(`Couldn't read the saved copy of ${this.browseId}: ${message(e)}`);
    }
  }

  async search(words: string[]) {
    const snapshot = this.snapshot;
    const saved = await this.read(0, words);
    if (!snapshot || snapshot !== this.snapshot || saved?.revision !== snapshot.revision) return null;
    return saved.tracks;
  }

  // Release the tail when leaving a large list. The first page stays instant.
  compact() {
    if (!this.snapshot || this.busy || this.tracks.length <= PAGE_SIZE) return;
    this.tracks = this.snapshot.tracks;
    this.offset = this.tracks.length;
  }

  private async persist() {
    if (!this.info || this.hasMore || this.discarded) return;
    const tracks = this.tracks;
    const header = {
      v: INDEX_VERSION, info: this.info, count: this.count,
      total: tracks.length, revision: crypto.randomUUID(),
    };
    for (let i = 0; i === 0 || i < tracks.length; i += PAGE_SIZE) {
      if (this.discarded || tracks !== this.tracks) return;
      const data = (i ? "" : JSON.stringify(header) + "\n") + encodeRows(tracks.slice(i, i + PAGE_SIZE));
      await invoke("index_put", {
        browseId: this.browseId, data, first: !i, last: i + PAGE_SIZE >= tracks.length,
      });
    }
    if (tracks === this.tracks && !this.discarded) {
      this.snapshot = { ...header, tracks: tracks.slice(0, PAGE_SIZE) };
    }
  }

  private save() {
    if (!this.indexed || this.discarded) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = undefined;
      const write = (this.writing ?? Promise.resolve()).then(() => this.persist()).catch((e) =>
        logWarn(`Couldn't save a copy of ${this.browseId}: ${message(e)}`),
      ).finally(() => {
        if (this.writing === write) this.writing = null;
        const route = nav.route;
        if (route.kind !== "list" || route.browseId !== this.browseId) this.compact();
        library.trim();
      });
      this.writing = write;
    }, 1000);
  }

  async discard() {
    this.discarded = true;
    clearTimeout(this.saveTimer);
    await this.writing;
  }

  private async fetchFirst() {
    if (this.loading) return;
    this.loading = true;
    this.error = null;
    try {
      const page = parseTrackListPage(await browseRaw({ browseId: this.browseId }));
      this.showDetails(page);
      this.tracks = page.tracks;
      likes.note(page.tracks, this.isLiked);
      this.continuation = page.continuation;
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
      library.trim();
    }
  }

  /** Take songs out of the list straight away (after removing them from the playlist). */
  remove(match: (t: Track) => boolean) {
    const before = this.tracks.length;
    this.tracks = this.tracks.filter((t) => !match(t));
    const removed = before - this.tracks.length;
    if (this.offset) {
      // A match from disk search can be beyond the loaded prefix.
      this.removals.push(match);
    } else if (!removed) return;
    this.edits++;
    this.snapshot = null;
    if (this.count !== undefined) this.count = Math.max(0, this.count - removed);
    if (this.offset) void this.all();
    else this.save();
  }

  /** Move a row into the gap before row `gap` straight away (after dragging it there). */
  move(from: number, gap: number) {
    const next = [...this.tracks];
    const [row] = next.splice(from, 1);
    if (!row) return;
    next.splice(gap > from ? gap - 1 : gap, 0, row);
    this.snapshot = null;
    this.tracks = next;
    this.edits++;
    if (this.offset) void this.all();
    else this.save();
  }

  /** Show new details straight away (after editing the playlist). */
  patch(info: Partial<TrackListPage>) {
    if (this.info) this.info = { ...this.info, ...info };
    if (info.title) titles[this.browseId] = info.title;
    this.snapshot = null;
    if (this.offset) void this.all();
    else this.save();
  }

  /** Every row (for filtering the whole list). */
  async all() {
    if (this.sync) await this.sync;
    while (this.offset) {
      const before = this.offset;
      await this.readMore();
      if (before === this.offset) break;
    }
    while (this.continuation && !this.error) {
      const before = this.continuation;
      await this.more();
      if (this.continuation === before) break; // still loading elsewhere, or stuck
    }
  }

  private readMore() {
    return (this.reading ??= this.appendPage(this.offset).finally(() => {
      this.reading = null;
      library.trim();
    }));
  }

  private async appendPage(start: number) {
    try {
      const saved = await this.read(start);
      if (start !== this.offset) return;
      if (!saved?.tracks.length || (this.snapshot && saved.revision !== this.snapshot.revision)) {
        throw new Error("Saved playlist changed. Refresh to load more.");
      }
      const rows = this.removals.length
        ? saved.tracks.filter((row) => !this.removals.some((match) => match(row)))
        : saved.tracks;
      if (this.count !== undefined) this.count = Math.max(0, this.count - (saved.tracks.length - rows.length));
      this.tracks = this.tracks.concat(rows);
      likes.note(rows, this.isLiked);
      this.offset = start + saved.tracks.length;
      if (this.offset >= saved.total) {
        this.offset = 0;
        this.removals = [];
        if (!this.snapshot) this.save();
      }
    } catch (e) {
      this.error = message(e);
    }
  }

  /** Fetch the next batch (called when scrolling near the end). A saved list being
   *  downloaded is already fetching every batch. */
  async more() {
    if (this.offset) return this.readMore();
    if (this.loading || this.sync || !this.continuation) return;
    this.loading = true;
    try {
      const batch = parseTrackContinuation(await browseRaw({ continuation: this.continuation }), this.info?.byline);
      this.tracks = [...this.tracks, ...batch.tracks];
      likes.note(batch.tracks, this.isLiked);
      this.continuation = batch.continuation;
      this.save();
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
    }
  }
}

/** An artist's own page (UC…). */
export class ArtistPageStore {
  info = $state.raw<ArtistPage | null>(null);
  loading = $state(false);
  error = $state<string | null>(null);

  constructor(readonly browseId: string) {}

  async load() {
    if (this.loading || this.info) return;
    this.loading = true;
    this.error = null;
    try {
      this.info = parseArtistPage(await browseRaw({ browseId: this.browseId }));
      if (this.info.name) titles[this.browseId] = this.info.name;
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
    }
  }
}

/** The key a page of shelves is kept (and titled) under: its browse id, plus params if any. */
export const shelfKey = (link: BrowseLink) => (link.params ? `${link.browseId}|${link.params}` : link.browseId);

/** A page of shelves: Home (per mood chip), Explore, a genre, the charts…
 *  More shelves load as you scroll. */
export class ShelfPageStore {
  title = $state("");
  chips = $state.raw<Chip[]>([]);
  shelves = $state.raw<Shelf[]>([]);
  loading = $state(false);
  loaded = $state(false);
  error = $state<string | null>(null);
  private continuation = $state<string | undefined>(undefined);
  private loadedAt = 0;

  constructor(readonly link: BrowseLink) {}

  get hasMore() {
    return !!this.continuation;
  }

  async load() {
    if (this.loading || this.loaded) return;
    await this.fetchFirst();
  }

  /** Fetch it again if it's older than `maxAgeMs` (keeping the old shelves on screen meanwhile). */
  async refreshIfOlder(maxAgeMs: number) {
    if (this.loaded && !this.loading && Date.now() - this.loadedAt > maxAgeMs) await this.fetchFirst();
  }

  private async fetchFirst() {
    this.loading = true;
    this.error = null;
    try {
      const page = parseShelfPage(await browseRaw(this.link));
      this.title = page.title;
      // Some pages (the charts) have no heading of their own: name their tab anyway.
      titles[shelfKey(this.link)] =
        page.title || EXPLORE_LINKS.find((l) => l.browseId === this.link.browseId)?.title || "Explore";
      this.chips = page.chips;
      this.shelves = page.shelves;
      this.continuation = page.continuation;
      this.loaded = true;
      this.loadedAt = Date.now();
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
    }
  }

  /** Fetch the next shelves (called when scrolling near the end). */
  async more() {
    if (this.loading || !this.continuation) return;
    this.loading = true;
    this.error = null;
    try {
      const batch = parseShelfContinuation(await browseRaw({ continuation: this.continuation }));
      this.shelves = [...this.shelves, ...batch.shelves];
      // A token that leads nowhere new would otherwise be asked for forever.
      this.continuation = batch.shelves.length ? batch.continuation : undefined;
    } catch (e) {
      this.error = message(e);
    } finally {
      this.loading = false;
    }
  }
}

class Library {
  playlists = new Collection<Card>(BROWSE.playlists, parseLibraryPlaylists, parseLibraryPlaylistsContinuation);
  albums = new Collection<Card>(BROWSE.albums, parseLibraryAlbums, parseLibraryAlbumsContinuation);
  artists = new Collection<LibraryArtist>(BROWSE.artists, parseLibraryArtists, parseLibraryArtistsContinuation);
  private pages = new Recent<TrackPage>(3, (page, id) => untrack(() => {
    const route = nav.route;
    return page.busy || (route.kind === "list" && route.browseId === id);
  }));
  private artistPages = new Recent<ArtistPageStore>(4);
  private shelfPages = new Recent<ShelfPageStore>(5, (_, key) =>
    key === SHELF_PAGES.home || key === SHELF_PAGES.explore);

  trim() {
    this.pages.trim();
  }

  /** The mood chip picked on Home ("Energize", "Relax"…), as its params. Kept for the session. */
  homeChip = $state<string | undefined>(undefined);

  shelfPage(link: BrowseLink): ShelfPageStore {
    const key = shelfKey(link);
    return this.shelfPages.use(key, () => new ShelfPageStore(link));
  }

  artist(browseId: string): ArtistPageStore {
    return this.artistPages.use(browseId, () => new ArtistPageStore(browseId));
  }

  page(browseId: string): TrackPage {
    return this.pages.use(browseId, () => new TrackPage(browseId));
  }

  /** A page only if it has been opened (so changes don't fetch pages nobody looks at). */
  openedPage(browseId: string): TrackPage | undefined {
    return this.pages.peek(browseId);
  }

  /** Drop a page that no longer exists (a deleted playlist). */
  async forget(browseId: string) {
    const page = this.pages.peek(browseId);
    this.pages.delete(browseId);
    await page?.discard();
    invoke("index_forget", { browseId }).catch(() => {});
  }
}

export const library = new Library();

/** Your playlists as the sidebar lists them: pinned first (most recently pinned on top),
 *  then the rest in YouTube Music's order. Liked Songs isn't among them. */
export function sidebarPlaylists(): Card[] {
  const all = library.playlists.items.filter((p) => p.browseId !== BROWSE.likedSongs);
  const pinned = ui.pinned
    .toReversed()
    .map((id) => all.find((p) => p.browseId === id))
    .filter((p): p is Card => !!p);
  return [...pinned, ...all.filter((p) => !ui.isPinned(p.browseId))];
}
