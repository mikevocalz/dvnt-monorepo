import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeQualityPlan,
  encodeQualityPlan,
  speakingIds,
  speakingTileKeys,
  tilesToPeople,
  variantForLayer,
  variantForPeer,
} from "./stage-wiring.ts";
import { buildStageModel, DEFAULT_VIEW_PREFS, layerRequests } from "../room-stage-model.ts";

test("layers map onto the SDK variant names", () => {
  assert.equal(variantForLayer("low"), "VARIANT_LOW");
  assert.equal(variantForLayer("medium"), "VARIANT_MEDIUM");
  assert.equal(variantForLayer("high"), "VARIANT_HIGH");
});

test("VAD records become tile keys through the peer map", () => {
  const peers: Array<[string, string | null]> = [["ana", "p-ana"], ["ben", "p-ben"], ["cy", null], ["local", "p-me"]];
  assert.deepEqual(speakingTileKeys({ "p-ben": true, "p-ana": false, "p-me": true }, peers), ["ben", "local"]);
  assert.deepEqual(speakingTileKeys({ "p-unknown": true }, peers), [], "a peer with no tile is ignored");
  assert.deepEqual(speakingTileKeys({}, peers), []);
});

test("quality plan round-trips and skips tiles without a peer", () => {
  const peerOf = (key: string) => ({ ana: "p-ana", ben: "p-ben" } as Record<string, string>)[key];
  const plan = encodeQualityPlan([{ id: "ben", layer: "high" }, { id: "ana", layer: "low" }, { id: "cy", layer: "medium" }], peerOf);
  assert.equal(plan, "p-ana=VARIANT_LOW\np-ben=VARIANT_HIGH");
  const decoded = decodeQualityPlan(plan);
  assert.equal(decoded.get("p-ben"), "VARIANT_HIGH");
  assert.equal(variantForPeer(decoded, "p-ben"), "VARIANT_HIGH");
  assert.equal(variantForPeer(decoded, "p-zed"), "VARIANT_LOW", "an unplanned peer gets the low layer");
  assert.equal(decodeQualityPlan("garbage\n=VARIANT_LOW\np=VARIANT_HUGE").size, 0);
});

test("peer ids containing = still decode", () => {
  assert.equal(decodeQualityPlan("a=b=VARIANT_MEDIUM").get("a=b"), "VARIANT_MEDIUM");
});

test("tiles become layout people with roles and video", () => {
  const people = tilesToPeople([
    { key: "h", isHost: true, isCoHost: false, isCameraOn: true },
    { key: "c", isHost: false, isCoHost: true, isCameraOn: false },
    { key: "g", isHost: false, isCoHost: false, isCameraOn: true, isHandRaised: true },
  ]);
  assert.deepEqual(people.map((p) => [p.id, p.role, p.hasVideo, p.handRaisedAt]), [
    ["h", "host", true, null], ["c", "co-host", false, null], ["g", "guest", true, 2],
  ]);
});

test("speaking ids leave you out", () => {
  assert.deepEqual(speakingIds([{ key: "local", isSpeaking: true }, { key: "b", isSpeaking: true }, { key: "a", isSpeaking: true }, { key: "c" }], "local"), ["a", "b"]);
});

test("a web grid of many people decodes the page and asks low for the rest", () => {
  const tiles = Array.from({ length: 30 }, (_, i) => ({
    key: i === 0 ? "local" : `g${String(i).padStart(2, "0")}`,
    isHost: i === 1, isCoHost: false, isCameraOn: true,
  }));
  const model = buildStageModel({
    stage: { width: 1280, height: 720 },
    people: tilesToPeople(tiles),
    selfId: "local",
    prefs: { ...DEFAULT_VIEW_PREFS, view: "grid" },
    hostDefault: null, isEvent: false, page: 0, pins: [], spotlight: [], platform: "web",
    mainSpeakerId: null, chipSpeakerId: null, recentSpeakers: [], previousOrder: null, previousView: null,
  });
  const remote = tiles.filter((t) => t.key !== "local").map((t) => t.key);
  const requests = layerRequests(model.layout, remote);
  const plan = decodeQualityPlan(encodeQualityPlan(requests, (key) => `p-${key}`));
  assert.equal(plan.size, remote.length, "every remote peer gets a request");
  const onPage = new Set(model.layout.tiles.map((t) => t.id));
  for (const key of remote) {
    if (!onPage.has(key) && !model.layout.decode.some((c) => c.id === key)) {
      assert.equal(plan.get(`p-${key}`), "VARIANT_LOW", `${key} is off the page and asks for low`);
    }
  }
});
