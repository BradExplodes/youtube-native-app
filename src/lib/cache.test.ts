import { expect, it } from "vitest";
import { Recent } from "./cache";
import { encodeRows } from "./ytm/trackIndex";

it("evicts the least recently used entry, including cached misses", () => {
  const cache = new Recent<string | null>(2);
  cache.use("a", () => null);
  cache.use("b", () => "B");
  expect(cache.use("a", () => "A")).toBeNull();
  cache.use("c", () => "C");
  expect(cache.peek("b")).toBeUndefined();
  expect(cache.peek("a")).toBeNull();
});

it("retains busy pages until trimmed", () => {
  let busy = true;
  const cache = new Recent<number>(1, () => busy);
  cache.use("a", () => 1);
  cache.use("b", () => 2);
  expect(cache.peek("a")).toBe(1);
  busy = false;
  cache.trim();
  expect(cache.peek("a")).toBeUndefined();
  expect(cache.peek("b")).toBe(2);
});

it("keeps Unicode and embedded separators intact in one searchable row", () => {
  const t = { title: "Caf\u00e9\tLive\n", artists: [{ name: "ARTIST" }], explicit: false, available: true, videoId: "x" };
  const line = encodeRows([t]);
  expect(line.split("\n")).toHaveLength(2);
  const [key, row] = line.split("\t");
  expect(JSON.parse(key)).toBe("cafe\tlive\n artist ");
  expect(JSON.parse(row)).toEqual(t);
});
