// Keeping a saved copy of a playlist (or Liked Songs) up to date cheaply. A full
// download takes one request per 100 songs, one after another, so after the first one
// in a session we only fetch the first batch and see whether that's enough.
import type { Track } from "./types";

/** The song count from a list's header ("1,234 songs • 3+ hours", "117 songs"), in any
 *  language: the digits before the first "•". Undefined when there's no number. */
export function songCount(secondSubtitle: string | undefined): number | undefined {
  const digits = (secondSubtitle ?? "").split("•")[0].replace(/\D/g, "");
  return digits ? Number(digits) : undefined;
}

/** The same row of the same list: same song, and (in a playlist) the same row id. */
const sameRow = (a: Track, b: Track) => a.videoId === b.videoId && (a.setVideoId ?? "") === (b.setVideoId ?? "");

/**
 * Bring a saved copy up to date from the list's first batch alone, when that's enough:
 * - the first batch is the whole list: it replaces the copy;
 * - the count went up by N and the first batch is N new songs followed by the top of
 *   the saved copy: songs were added at the top (new likes; songs this app adds to a
 *   playlist). They go on top, and the rest of the copy is kept;
 * - the same count and the same top songs: nothing changed (the same array comes back).
 * Anything else (songs added at the bottom, removed, reordered, or no count to go on)
 * returns null: the whole list has to be downloaded again.
 */
export function softMerge(
  saved: Track[],
  savedCount: number | undefined,
  first: Track[],
  count: number | undefined,
  hasMore: boolean,
): Track[] | null {
  if (!hasMore) return first;
  if (count === undefined || savedCount === undefined) return null;
  const added = count - savedCount;
  // Every one of the first batch new (or fewer songs): can't tell where the copy joins on.
  if (added < 0 || added >= first.length) return null;
  const overlap = first.length - added;
  if (saved.length < overlap) return null;
  for (let i = 0; i < overlap; i++) if (!sameRow(first[added + i], saved[i])) return null;
  if (added === 0) return saved;
  return [...first, ...saved.slice(overlap)];
}

export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

export function searchKey(t: Track) {
  return fold([t.title, ...t.artists.map((a) => a.name), t.album?.name ?? ""].join(" "));
}

export function encodeRows(rows: Track[]) {
  return rows.map((t) => JSON.stringify(searchKey(t)) + "\t" + JSON.stringify(t) + "\n").join("");
}
