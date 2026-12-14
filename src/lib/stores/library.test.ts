import { expect, it, vi } from "vitest";
import { TrackPage } from "./library.svelte";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("$lib/ipc", () => ({ logWarn: vi.fn() }));
vi.mock("$lib/stores/ui.svelte", () => ({ ui: {} }));
vi.mock("$lib/stores/nav.svelte", () => ({ nav: { route: { kind: "home" } }, notFound: () => false }));
vi.mock("$lib/ytm/api", () => ({
  BROWSE: { likedSongs: "VLLM" },
  browseRaw: async () => { throw new Error("offline"); },
}));

it("searches a saved playlist offline and removes a match beyond the loaded prefix", async () => {
  const header = JSON.stringify({ v: 2, total: 401, revision: "a", info: { title: "Test" } });
  const rows = Array.from({ length: 401 }, (_, i) => JSON.stringify({
    videoId: String(i), title: "Song " + i, artists: [], available: true, explicit: false,
  }));
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd !== "index_get") throw new Error(cmd);
    const { start, words } = args as { start: number; words: string[] };
    const found = words.length ? [rows[400]] : rows.slice(start, start + 200);
    return [header, ...found].join("\n");
  });
  const page = new TrackPage("VLtest");
  await page.load();
  expect(page.tracks).toHaveLength(200);
  expect((await page.search(["400"]))?.[0].videoId).toBe("400");
  await Promise.all([page.more(), page.more()]);
  expect(page.tracks).toHaveLength(400);
  page.compact();
  expect(page.tracks).toHaveLength(200);
  page.remove((row) => row.videoId === "400");
  await page.all();
  expect(page.hasMore).toBe(false);
  expect(page.tracks).toHaveLength(400);
  expect(page.tracks.at(-1)?.videoId).toBe("399");
  await page.discard();
});
