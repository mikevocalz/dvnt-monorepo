// Behaviour tests for full-room retries on the native room screen. The real
// route module, useVideoRoom and useFullRoomRetry run on happy-dom with media,
// platform and network modules replaced by recording fakes
// (scripts/lib/native-room-harness.cjs). The retry hook's own timing is covered
// by scripts/test-lynk-full-room-retry.cjs; these tests cover how the screen
// wires it. Nothing here reaches a device, relay or server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createNativeRoomHarness, bundledExportNames } = require("../../../../../scripts/lib/native-room-harness.cjs");

type Harness = any;
const SHEET = { within: '[role="dialog"]' };
const joins = (h: Harness) => h.f.callsTo("videoApi.joinRoom").length;

async function withFullRoom(run: (h: Harness) => Promise<void>, setup: (h: Harness) => void = () => {}) {
  const h = await createNativeRoomHarness();
  try {
    h.joinWith(() => h.f.fullResponse());
    setup(h);
    await h.enterRoom({ anonymous: true, camera: true, microphone: true });
    assert.match(h.text(), /AT CAPACITY/);
    await run(h);
  } finally {
    await h.dispose();
  }
}

/** Each join must follow a reset of camera and microphone to off. */
function assertEveryJoinWasReviewed(h: Harness) {
  let cameraOff = false, micOff = false;
  for (const call of h.f.calls) {
    if (call.name === "media.setCameraEnabled" && call.args[0] === false) cameraOff = true;
    if (call.name === "media.setMicEnabled" && call.args[0] === false) micOff = true;
    if (call.name === "videoApi.joinRoom") {
      assert.ok(cameraOff && micOff, "camera and microphone are turned off before every join");
      assert.equal(call.args[0].anonymous, true, "every join keeps the reviewed anonymous choice");
      cameraOff = micOff = false;
    }
  }
}

test("Try again on the full sheet runs the reviewed join and admits when a seat opens", () => withFullRoom(async (h) => {
  assert.ok(h.has("Try again", SHEET));
  h.joinWith((request: any) => h.f.joinResponse(request.roomId, request.anonymous));
  await h.press("Try again", SHEET);
  assert.equal(joins(h), 2);
  assert.doesNotMatch(h.text(), /This Lynk is full/);
  assert.equal(h.f.broadcast.room, h.f.roomId);
  assert.equal(h.f.callsTo("media.setMicEnabled").at(-1).args[0], true, "the reviewed microphone choice is applied after admission");
  assert.equal(h.f.callsTo("media.setCameraEnabled").at(-1).args[0], true, "the reviewed camera choice is applied after admission");
  assertEveryJoinWasReviewed(h);
}));

test("automatic retries run only after opt-in and through the same reviewed join", () => withFullRoom(async (h) => {
  await h.advance(60_000);
  assert.equal(joins(h), 1, "nothing retries until the person opts in");
  await h.press("Try automatically", SHEET);
  assert.ok(h.has("Stop trying automatically", SHEET));
  assert.match(h.text(), /Next attempt in 5s/);
  await h.advance(5_000);
  assert.equal(joins(h), 2);
  await h.advance(10_000);
  assert.equal(joins(h), 3);
  h.joinWith((request: any) => h.f.joinResponse(request.roomId, request.anonymous));
  await h.advance(20_000);
  assert.equal(joins(h), 4);
  assert.doesNotMatch(h.text(), /This Lynk is full/);
  assert.equal(h.f.broadcast.room, h.f.roomId);
  assertEveryJoinWasReviewed(h);
}));

test("backgrounding the app stops automatic retries and returning does not resume them", () => withFullRoom(async (h) => {
  await h.press("Try automatically", SHEET);
  await h.setAppState("background");
  await h.advance(120_000);
  assert.equal(joins(h), 1);
  await h.setAppState("active");
  await h.advance(120_000);
  assert.equal(joins(h), 1);
  assert.ok(h.has("Try automatically", SHEET));
}));

test("automatic retries cannot start while the app is in the background", () => withFullRoom(async (h) => {
  await h.setAppState("background");
  await h.press("Try automatically", SHEET);
  await h.advance(60_000);
  assert.equal(joins(h), 1);
}));

test("leaving the screen stops automatic retries", () => withFullRoom(async (h) => {
  await h.press("Try automatically", SHEET);
  await h.blur();
  await h.focus();
  await h.advance(120_000);
  assert.equal(joins(h), 1);
  assert.ok(h.has("Try automatically", SHEET));
}));

test("a host at their plan limit gets plans, never automatic retries", () => withFullRoom(async (h) => {
  assert.match(h.text(), /Your room is full/);
  assert.equal(h.has("Try automatically", SHEET), false);
  await h.press("View plans", SHEET);
  assert.deepEqual(h.f.callsTo("router.push").map((call: any) => call.args[0]), ["/settings/order"]);
  await h.advance(120_000);
  assert.equal(joins(h), 1);
}, (h) => h.joinWith(() => h.f.fullResponse({ current: 10, max: 10, isHost: true }))));

test("a room that closes while retrying stops automatic retries", () => withFullRoom(async (h) => {
  await h.press("Try automatically", SHEET);
  await h.emitPostgres(`room-closed:${h.f.roomId}`, { status: "ended" });
  assert.match(h.text(), /This Lynk has ended/);
  await h.advance(120_000);
  assert.equal(joins(h), 1);
}));

test("an ejection recorded for this room stops automatic retries", () => withFullRoom(async (h) => {
  await h.press("Try automatically", SHEET);
  await h.act(() => h.modules.useVideoRoomStore.getState().setEjected({ action: "kick", reason: "Removed by host" }));
  await h.advance(120_000);
  assert.equal(joins(h), 1);
}));

test("Back to Lynks on the full sheet stops retries, leaves and returns to the list", () => withFullRoom(async (h) => {
  await h.press("Try automatically", SHEET);
  await h.press("Back to Lynks", SHEET);
  await h.advance(120_000);
  assert.equal(joins(h), 1);
  const [leave] = h.f.callsTo("sneakyLynkApi.leaveRoom");
  assert.equal(leave.args[0], h.f.roomId);
  assert.equal(typeof leave.args[1].isCurrent, "function");
  assert.deepEqual(h.f.callsTo("router.replace").map((call: any) => call.args[0]), ["/messages?tab=lynk"]);
}));

test("a retry admitted after the app went to the background is released, not published", () => withFullRoom(async (h) => {
  const late = h.deferred();
  h.joinWith(() => late.promise);
  await h.press("Try automatically", SHEET);
  await h.advance(5_000);
  assert.equal(joins(h), 2);
  assert.match(h.text(), /Trying/);
  await h.setAppState("background");
  await h.act(() => late.resolve(h.f.joinResponse(h.f.roomId, true)));
  const leaves = h.f.callsTo("sneakyLynkApi.leaveRoom");
  assert.equal(leaves.length, 1, "the abandoned membership is cleaned up");
  assert.equal(leaves[0].args[1].isCurrent(), true);
  assert.equal(h.f.broadcast.room, undefined, "no media for an abandoned admission");
  assert.ok(h.f.broadcasts.every((entry: any) => !entry.canPublish), "nothing was ever published");
}));

test("a background reported in the same tick as a join response still releases the admission", () => withFullRoom(async (h) => {
  const late = h.deferred();
  h.joinWith(() => late.promise);
  await h.press("Try automatically", SHEET);
  await h.advance(5_000);
  await h.act(() => {
    h.f.appState = "background";
    for (const listener of [...h.f.appStateListeners]) listener("background");
    late.resolve(h.f.joinResponse(h.f.roomId, true));
  });
  assert.equal(h.f.broadcast.room, undefined);
  assert.ok(h.f.broadcasts.every((entry: any) => !entry.canPublish));
  assert.equal(h.f.callsTo("sneakyLynkApi.leaveRoom").length, 1);
}));

test("a retry that resolves after an account switch is never cleaned up or published by the old account", () => withFullRoom(async (h) => {
  const late = h.deferred();
  h.joinWith(() => late.promise);
  await h.press("Try automatically", SHEET);
  await h.advance(5_000);
  assert.equal(joins(h), 2);
  await h.setAccount("account-b");
  await h.act(() => late.resolve(h.f.joinResponse(h.f.roomId, true)));
  assert.equal(h.f.callsTo("sneakyLynkApi.leaveRoom").length, 0, "the old identity may not touch the new account's membership");
  assert.equal(h.f.broadcast.room, undefined);
  await h.advance(120_000);
  assert.equal(joins(h), 2, "retries stop with the old account");
  assert.ok(h.has("Join Lynk"), "the new account reviews again");
}));

test("an account switch in the same render as a retry still revokes it", () => withFullRoom(async (h) => {
  const late = h.deferred();
  h.joinWith(() => late.promise);
  await h.press("Try automatically", SHEET);
  await h.advance(5_000);
  await h.act(() => { h.switchAccountSync("account-b"); h.switchAccountSync("account-a"); late.resolve(h.f.joinResponse(h.f.roomId, true)); });
  assert.equal(h.f.broadcast.room, undefined);
  assert.equal(h.f.callsTo("sneakyLynkApi.leaveRoom").length, 0);
}));

test("the full sheet explains an in-flight manual retry and the cooldown that follows", () => withFullRoom(async (h) => {
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  await h.press("Try again", SHEET);
  assert.match(h.text(), /The current request is finishing\. No further automatic attempts are scheduled\./);
  assert.match(h.text(), /Trying again/);
  await h.act(() => pending.resolve(h.f.fullResponse()));
  assert.ok(h.has("Try again in 5s", SHEET));
  assert.equal(h.isDisabled("Try again in 5s", SHEET), true, "repeated taps cannot bypass the cooldown");
  await h.advance(5_000);
  assert.ok(h.has("Try again", SHEET));
}));

test("the full sheet and error copy make no notification or queue promises", () => withFullRoom(async (h) => {
  assert.doesNotMatch(h.text(), /Notify me|slide you in|Watching|notify/i);
  const classify = h.modules.classifySneakyLynkError;
  const inputs: Array<[string | undefined, string, Record<string, unknown> | undefined]> = [
    ["conflict", "Room is full", { reason: "room_full", current: 12, max: 12, isHost: false }],
    ["conflict", "Room is full", { reason: "room_full", current: 12, max: 12, isHost: true }],
    ["conflict", "Room is full", undefined],
    [undefined, "", { reason: "room_ended" }], [undefined, "", { reason: "waiting_for_host" }],
    [undefined, "", { reason: "ROOM_APP_ONLY" }], ["rate_limited", "Too many requests", undefined],
    ["forbidden", "Forbidden", undefined], ["unauthorized", "Unauthorized", undefined], [undefined, "boom", undefined],
  ];
  for (const [code, message, detail] of inputs) {
    const copy = classify(code, message, detail);
    assert.doesNotMatch(`${copy.title} ${copy.body} ${copy.ctaLabel ?? ""}`, /Notify me|slide you in/i);
  }
}));

test("an open full sheet never polls capacity or joins by itself", () => withFullRoom(async (h) => {
  const before = h.f.calls.length;
  await h.advance(5 * 60_000);
  // The presence heartbeat is a separate concern and is not counted here.
  const network = h.callsSince(before).filter((name: string) => name !== "sneakyLynkApi.heartbeat" &&
    (name.startsWith("videoApi.") || name.startsWith("sneakyLynkApi.") || name.startsWith("supabase.")));
  assert.deepEqual(network, []);
  assert.match(h.text(), /This Lynk is full/);
}));

test("the feature barrel does not export a capacity watcher", async () => {
  const names: string[] = await bundledExportNames("packages/app/features/sneaky-lynk/index.ts");
  assert.ok(names.includes("useFullRoomRetry"), "the barrel was read");
  assert.equal(names.includes("useRoomCapacityWatcher"), false);
});
