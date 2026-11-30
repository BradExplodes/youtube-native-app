// Development only: the phone page opened from the dev server (no app around it). Its
// "PC" is the pretend player that $lib/dev/preview.ts sets up, reached through the
// mocked app commands. Never part of a real build's phone page.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Playback, QueueItem, Snapshot } from "$lib/ipc";
import type { Connection, Handlers } from "./client";

export function fakeConnect(h: Handlers): Connection {
  const stops: (() => void)[] = [];
  invoke<Snapshot>("player_status").then((data) => {
    h.onEvent({ kind: "snapshot", data });
    h.onConnected(true);
  });
  listen<Playback>("player://playback", (e) => h.onEvent({ kind: "playback", data: e.payload })).then((u) => stops.push(u));
  listen<{ items: QueueItem[] }>("player://queue", (e) => h.onEvent({ kind: "queue", data: e.payload })).then((u) =>
    stops.push(u),
  );
  return {
    command: (cmd) => invoke("player_cmd", { cmd }),
    browse: (request) => invoke("browse", { request }),
    handoff: async () => "preview-handoff",
    close: () => stops.forEach((s) => s()),
  };
}
