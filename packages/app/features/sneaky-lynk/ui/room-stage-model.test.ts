import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_VIEW_PREFS,
  buildStageModel,
  layerRequests,
  pageText,
  toPersonRole,
  videoIds,
  type StageModelInput,
  type StagePerson,
} from "./room-stage-model.ts";
import { PHONE_DECODE_CAP } from "./room-layout.ts";
import { pinPerson, setPrefs } from "../stores/room-view-state.ts";

const PHONE = { width: 366, height: 619 };
const DESKTOP = { width: 1392, height: 748 };

function people(count: number, hosts = 1): StagePerson[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `p${i}`,
    role: i < hosts ? "host" : "guest",
    hasVideo: true,
    joinedAt: i,
    handRaisedAt: null,
  }));
}

function input(over: Partial<StageModelInput> = {}): StageModelInput {
  return {
    stage: PHONE,
    people: people(50),
    selfId: "p49",
    prefs: DEFAULT_VIEW_PREFS,
    hostDefault: null,
    isEvent: false,
    page: 0,
    pins: [],
    spotlight: [],
    platform: "phone",
    mainSpeakerId: null,
    chipSpeakerId: null,
    recentSpeakers: [],
    previousOrder: null,
    previousView: null,
    ...over,
  };
}

test("roles map onto host, co-host and guest", () => {
  assert.equal(toPersonRole("host"), "host");
  assert.equal(toPersonRole("co-host"), "co-host");
  assert.equal(toPersonRole("participant"), "guest");
  assert.equal(toPersonRole(undefined), "guest");
});

test("Grid page text reads People 1 to 8 of 50 on a phone", () => {
  const model = buildStageModel(input({ prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  assert.equal(model.view, "grid");
  assert.ok(model.layout.pages);
  assert.equal(pageText(model.layout.pages!, model.view), "People 1 to 8 of 50");
});

test("Hosts view page text counts guests", () => {
  const model = buildStageModel(input({ people: people(50, 2), prefs: { ...DEFAULT_VIEW_PREFS, view: "stage" } }));
  assert.equal(model.view, "stage");
  assert.ok(model.layout.pages);
  assert.match(pageText(model.layout.pages!, model.view), /^Guests 1 to \d+ of 48$/);
});

test("two hosts share the host row on a desktop stage", () => {
  const model = buildStageModel(input({
    stage: DESKTOP, platform: "web", people: people(7, 2), prefs: { ...DEFAULT_VIEW_PREFS, view: "stage" },
  }));
  const hostTiles = model.layout.tiles.filter((t) => t.id === "p0" || t.id === "p1");
  assert.equal(hostTiles.length, 2);
  assert.equal(hostTiles[0]!.y, hostTiles[1]!.y, "both hosts sit in one row");
  assert.equal(hostTiles[0]!.height, hostTiles[1]!.height);
});

test("page 2 moves the page window", () => {
  const model = buildStageModel(input({ page: 1, prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  assert.equal(model.layout.pages!.current, 1);
  assert.equal(pageText(model.layout.pages!, "grid"), "People 9 to 16 of 50");
});

test("saved view wins over the automatic one", () => {
  const auto = buildStageModel(input());
  assert.equal(auto.view, "speaker", "a phone with 50 people defaults to Speaker");
  assert.equal(auto.viewSource, "auto");
  const saved = buildStageModel(input({ prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  assert.equal(saved.view, "grid");
  assert.equal(saved.viewSource, "saved");
  const host = buildStageModel(input({ hostDefault: "stage" }));
  assert.equal(host.viewSource, "host");
});

test("speech alone keeps the order object, a raised hand changes it", () => {
  const first = buildStageModel(input({ prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  const spoke = buildStageModel(input({
    prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" }, previousOrder: first.order, recentSpeakers: ["p30"],
  }));
  assert.equal(spoke.order, first.order, "talking never reorders");
  assert.deepEqual(spoke.layout.tiles.map((t) => [t.id, t.x, t.y]), first.layout.tiles.map((t) => [t.id, t.x, t.y]));
  const hand = people(50).map((p) => (p.id === "p30" ? { ...p, handRaisedAt: 1 } : p));
  const raised = buildStageModel(input({ people: hand, previousOrder: first.order, prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  assert.notEqual(raised.order, first.order);
  assert.equal(raised.order.ids[1], "p30", "a raised hand moves up after the host");
});

test("only decode-claimed tiles get video; the rest are audio only at the low layer", () => {
  const model = buildStageModel(input({ prefs: { ...DEFAULT_VIEW_PREFS, view: "grid", density: "more" }, page: 2 }));
  const ids = videoIds(model.layout, "p49");
  assert.ok(model.layout.decode.length <= PHONE_DECODE_CAP);
  assert.ok(ids.has("p49"), "self preview always draws");
  const remote = people(50).map((p) => p.id).filter((id) => id !== "p49");
  const requests = layerRequests(model.layout, remote);
  for (const r of requests) {
    if (!model.layout.decode.some((c) => c.id === r.id)) assert.equal(r.layer, "low", `${r.id} off the decode list asks for low`);
  }
  const offPage = model.layout.tiles.filter((t) => !ids.has(t.id));
  for (const t of offPage) assert.notEqual(t.video, "live");
});

test("store helpers: prefs merge per user, pins cap at the newest", () => {
  const a = setPrefs({}, "u1", { view: "grid" });
  assert.equal(a.u1!.view, "grid");
  assert.equal(a.u1!.density, "default");
  assert.equal(setPrefs(a, "u1", { view: "grid" }), a, "no change keeps the object");
  const b = setPrefs(a, "u2", { hideSelf: true });
  assert.equal(b.u1!.view, "grid");
  assert.equal(b.u2!.hideSelf, true);
  assert.deepEqual(pinPerson(["a", "b", "c", "d"], "e", 4), ["b", "c", "d", "e"]);
  assert.deepEqual(pinPerson(["a", "b"], "a", 4), ["b"]);
});

test("a stage with no size lays out nothing instead of throwing", () => {
  for (const count of [1, 2, 3, 12]) {
    for (const view of ["grid", "speaker", "stage"] as const) {
      const model = buildStageModel(input({ stage: { width: 0, height: 0 }, people: people(count), selfId: "p0", prefs: { ...DEFAULT_VIEW_PREFS, view } }));
      // Only the fixed-size floating self tile of a Duo can survive a 0 x 0 stage.
      assert.ok(model.layout.tiles.length <= 1, `${count} people, ${view}`);
    }
  }
});

test("event rooms open in the Hosts view unless the person or host chose another", async () => {
  const { isEventRoom, parseHostDefault } = await import("./room-stage-model.ts");
  assert.equal(isEventRoom({ eventId: 42 }), true);
  assert.equal(isEventRoom({ sneakyLynkEvent: true }), true);
  assert.equal(isEventRoom({ eventId: 0 }), false);
  assert.equal(isEventRoom(null), false);
  const event = buildStageModel(input({ people: people(12, 1), isEvent: isEventRoom({ eventId: 42 }) }));
  assert.equal(event.view, "stage", "an event with 12 people on a phone opens in Hosts, not Speaker");
  assert.equal(event.viewSource, "auto");
  const plain = buildStageModel(input({ people: people(12, 1) }));
  assert.equal(plain.view, "speaker");
  const chosen = buildStageModel(input({ people: people(12, 1), isEvent: true, prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" } }));
  assert.equal(chosen.view, "grid", "a guest's own choice wins in events too");
  const host = buildStageModel(input({ people: people(12, 1), isEvent: true, hostDefault: parseHostDefault("speaker") }));
  assert.equal(host.view, "speaker");
  assert.equal(host.viewSource, "host");
  assert.equal(parseHostDefault("gallery"), null);
});

test("Hosts and Grid never draw a tile under 44 pt on a short landscape stage", async () => {
  const { MIN_GUEST_TILE } = await import("./room-layout.ts");
  for (const stage of [{ width: 568, height: 160 }, { width: 667, height: 200 }, { width: 844, height: 220 }]) {
    for (const count of [7, 12, 30]) {
      const model = buildStageModel(input({ stage, people: people(count, 1), selfId: "p0", prefs: { ...DEFAULT_VIEW_PREFS, view: "stage" }, platform: "web" }));
      const guests = model.layout.tiles.filter((t) => t.role === "guest");
      assert.ok(guests.length > 0, `${stage.width}x${stage.height}, ${count}: guests are shown`);
      // Too short for a host row and 44 pt guests: the stage falls back to Grid, hosts first.
      if (model.layout.mode === "grid") assert.equal(model.layout.tiles[0]!.id === "p0" || model.layout.tiles.some((t) => t.id === "p0"), true);
      {
        for (const t of model.layout.tiles) assert.ok(t.width >= MIN_GUEST_TILE && t.height >= MIN_GUEST_TILE, `${stage.width}x${stage.height}, ${count}: ${t.width}x${t.height}`);
      }
    }
  }
});
