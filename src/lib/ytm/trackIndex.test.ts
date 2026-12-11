import { describe, expect, it } from "vitest";
import { softMerge, songCount } from "./trackIndex";
import type { Track } from "./types";

const t = (id: string, row?: string): Track => ({
  videoId: id,
  title: id,
  artists: [],
  explicit: false,
  available: true,
  setVideoId: row,
});
const ids = (list: Track[] | null) => list?.map((x) => x.videoId) ?? null;
/** Songs s0…s(n-1). */
const songs = (n: number, from = 0) => Array.from({ length: n }, (_, i) => t(`s${from + i}`));

describe("songCount", () => {
  it("reads the number before the first dot", () => {
    expect(songCount("117 songs")).toBe(117);
    expect(songCount("1,234 songs • 3+ hours")).toBe(1234);
    expect(songCount("1.234 Titel • 80 Minuten")).toBe(1234);
    expect(songCount("7 tracks • 14 minutes, 13 seconds")).toBe(7);
  });
  it("is undefined without a number", () => {
    expect(songCount("")).toBeUndefined();
    expect(songCount(undefined)).toBeUndefined();
    expect(songCount("No songs")).toBeUndefined();
  });
});

describe("softMerge", () => {
  const saved = songs(250); // s0…s249, first batch of 100 shown below

  it("keeps the same array when nothing changed", () => {
    expect(softMerge(saved, 250, songs(100), 250, true)).toBe(saved);
  });

  it("puts songs added at the top in front of the saved copy", () => {
    const first = [t("new1"), t("new2"), ...songs(98)];
    const merged = softMerge(saved, 250, first, 252, true);
    expect(merged?.length).toBe(252);
    expect(ids(merged)?.slice(0, 3)).toEqual(["new1", "new2", "s0"]);
    expect(ids(merged)?.at(-1)).toBe("s249");
  });

  it("asks for a full download when songs were added at the bottom", () => {
    expect(softMerge(saved, 250, songs(100), 251, true)).toBeNull();
  });

  it("asks for a full download when songs were removed or reordered", () => {
    expect(softMerge(saved, 250, songs(100, 1), 249, true)).toBeNull();
    const swapped = songs(100);
    [swapped[3], swapped[4]] = [swapped[4], swapped[3]];
    expect(softMerge(saved, 250, swapped, 250, true)).toBeNull();
  });

  it("tells playlist rows apart by their row id", () => {
    const rows = [t("a", "r1"), t("b", "r2")];
    expect(softMerge(rows, 2, [t("a", "r9"), t("b", "r2")], 2, true)).toBeNull();
  });

  it("asks for a full download with no count, or a whole batch of new songs", () => {
    expect(softMerge(saved, undefined, songs(100), 250, true)).toBeNull();
    expect(softMerge(saved, 250, songs(100), undefined, true)).toBeNull();
    expect(softMerge(saved, 250, songs(100, 500), 350, true)).toBeNull();
  });

  it("takes a first batch that is the whole list as it is", () => {
    const first = songs(7, 40);
    expect(softMerge(saved, 250, first, 7, false)).toBe(first);
  });
});
