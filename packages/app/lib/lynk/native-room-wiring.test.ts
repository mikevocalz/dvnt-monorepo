// Behaviour tests for the native room screen and useVideoRoom. The real route
// module and hook run on happy-dom with platform, media and network modules
// replaced by recording fakes (scripts/lib/native-room-harness.cjs). Nothing
// here reaches a device, relay or server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createNativeRoomHarness } = require("../../../../scripts/lib/native-room-harness.cjs");

type Harness = any;
const LIST_ROUTE = "/messages?tab=lynk";
const count = (h: Harness, name: string) => h.f.callsTo(name).length;

async function withHarness(run: (h: Harness) => Promise<void>, options: Record<string, unknown> = {}) {
  const h = await createNativeRoomHarness(options);
  try {
    await run(h);
  } finally {
    await h.dispose();
  }
}

test("roster changes neither rejoin nor end media, and a close records the roster size at that moment", () => withHarness(async (h) => {
  const id = h.f.roomId;
  h.modules.useLynkHistoryStore.getState().addRoom({ id, title: "Friday Lynk", isLive: true, status: "open", listeners: 0 });
  await h.enterRoom();
  assert.equal(count(h, "videoApi.joinRoom"), 1);
  const member = (n: number) => ({ user: { id: `listener-${n}`, username: `listener${n}` }, role: "listener" });
  await h.act(() => h.modules.useRoomStore.setState({ listeners: [member(1), member(2), member(3)] }));
  await h.act(() => h.modules.useRoomStore.setState({ listeners: [member(1), member(2), member(3), member(4)] }));
  assert.equal(count(h, "videoApi.joinRoom"), 1, "a roster update must not restart admission");
  assert.equal(count(h, "media.end"), 0, "a roster update must not end media");
  assert.equal(h.f.broadcast.room, id);

  // A participant sees the host end the room; history keeps the size seen now.
  await h.emitPostgres(`room-closed:${id}`, { status: "ended" });
  assert.match(h.text(), /The host has left\. This Lynk has ended\./);
  const entry = h.modules.useLynkHistoryStore.getState().rooms.find((room: any) => room.id === id);
  assert.equal(entry.status, "ended");
  assert.equal(entry.listeners, 4);
}));

test("unmounting the room ends media, stops audio and drops every room subscription", () => withHarness(async (h) => {
  await h.enterRoom();
  assert.ok(h.activeMemberSubscriptions().length > 0);
  assert.ok(h.activeChannels("video_room_lifecycle:").length > 0);
  await h.unmount();
  assert.ok(count(h, "media.end") >= 1);
  assert.ok(count(h, "audioSession.stop") >= 1);
  assert.equal(h.activeMemberSubscriptions().length, 0);
  assert.equal(h.f.eventSubscriptions.filter((entry: any) => entry.active).length, 0);
  assert.equal(h.activeChannels("video_room_lifecycle:").length, 0);
}));

test("switching account leaves the admitted room and asks the new account to review again", () => withHarness(async (h) => {
  await h.enterRoom();
  assert.equal(h.f.broadcast.room, h.f.roomId);
  const lookups = count(h, "sneakyLynkApi.getRoomById");
  await h.setAccount("account-b");
  assert.equal(h.f.broadcast.room, undefined, "the old account's media stops");
  assert.ok(count(h, "media.end") >= 1);
  assert.ok(h.has("Join Lynk"), "the new account sees pre-join review");
  assert.equal(count(h, "videoApi.joinRoom"), 1, "no automatic admission for the new account");
  assert.equal(count(h, "sneakyLynkApi.getRoomById"), lookups + 1, "the room is looked up again for the new account");
}));

test("an A to B to A switch inside one render still remounts the room", () => withHarness(async (h) => {
  await h.enterRoom();
  await h.act(() => { h.switchAccountSync("account-b"); h.switchAccountSync("account-a"); });
  assert.equal(h.f.broadcast.room, undefined, "the earlier admission does not survive the round trip");
  assert.ok(h.has("Join Lynk"), "the same account must review again");
  assert.equal(count(h, "videoApi.joinRoom"), 1);
}));

test("a room lookup that resolves after an account switch is ignored", () => withHarness(async (h) => {
  const late = h.deferred();
  h.f.lookupHandler = (id: string) => h.f.auth.user?.authId === "account-a" ? late.promise : h.f.lookupRoom(id);
  await h.render();
  assert.match(h.text(), /Getting your Lynk ready/);
  await h.setAccount("account-b");
  assert.ok(h.has("Join Lynk"));
  await h.act(() => late.resolve({ id: h.f.roomId, title: "Stale title", status: "ended", hasVideo: false }));
  assert.doesNotMatch(h.text(), /Stale title|has ended/);
  assert.ok(h.has("Join Lynk"));
}));

test("after an A to B to A switch the earlier room lookup is never shown, even for one frame", () => withHarness(async (h) => {
  h.f.lookupRoom = (id: string) => ({ id, title: "First lookup", status: "open", isLive: true, hasVideo: true, listeners: 0, speakers: [] });
  await h.render();
  assert.match(h.text(), /First lookup/);
  const fresh = h.deferred();
  h.f.lookupHandler = () => fresh.promise;
  const frames = h.watchCommittedText();
  await h.act(() => { h.switchAccountSync("account-b"); h.switchAccountSync("account-a"); });
  const committed = await frames.stop();
  assert.doesNotMatch(committed, /First lookup|Join Lynk/, "the previous session's lookup must not render");
  assert.match(h.text(), /Getting your Lynk ready/);
  await h.act(() => fresh.resolve({ id: h.f.roomId, title: "Second lookup", status: "open", isLive: true, hasVideo: true, listeners: 0, speakers: [] }));
  assert.match(h.text(), /Second lookup/);
}));

test("media is requested for the room only after admission, and publishing only for publisher roles", () => withHarness(async (h) => {
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  await h.enterRoom();
  assert.deepEqual(h.f.broadcasts, [{ room: undefined, canPublish: false }], "no room or publish intent before admission");
  await h.act(() => pending.resolve(h.f.joinResponse(h.f.roomId, false, "listener")));
  assert.deepEqual(h.f.broadcast, { room: h.f.roomId, canPublish: false }, "a listener subscribes without publishing");
  await h.emitRoomEvent({ type: "role_changed", targetId: h.f.auth.user.id, payload: { newRole: "participant" } });
  assert.deepEqual(h.f.broadcast, { room: h.f.roomId, canPublish: true }, "a participant publishes");
}));

test("a fishjam-webrtc room sends its grant to the provider only after admission, and never opens MoQ", () => withHarness(async (h) => {
  // WS-1 (#350): the conference path replaces MoQ for fishjam-webrtc rooms.
  const joins = () => (h.f.fishjamCalls ?? []).filter((call: unknown[]) => call[0] === "joinRoom");
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  await h.enterRoom();
  assert.deepEqual(joins(), [], "no provider join before admission");
  const response = h.f.joinResponse(h.f.roomId, false, "participant");
  Object.assign(response.data.room, { mediaTransport: "fishjam-webrtc", fishjamAppId: "fixture-app" });
  response.data.token = "fixture-peer-token";
  await h.act(() => pending.resolve(response));
  await h.act(async () => { await Promise.resolve(); });
  assert.deepEqual(joins(), [["joinRoom", { peerToken: "fixture-peer-token" }]], "one provider join with the granted token");
  assert.equal(h.f.broadcast.room, undefined, "MoQ is never opened for a conference room");
  assert.equal(h.f.broadcast.canPublish, false);

  // Losing admission (another account signs in) leaves the provider room even
  // though the grant is still stored, and the new account is not joined.
  const leavesBefore = (h.f.fishjamCalls ?? []).filter((call: unknown[]) => call[0] === "leaveRoom").length;
  await h.setAccount("account-b");
  const leaves = (h.f.fishjamCalls ?? []).filter((call: unknown[]) => call[0] === "leaveRoom").length;
  assert.ok(leaves > leavesBefore, "the provider session ends with admission");
  assert.equal(joins().length, 1, "no provider join for the new account");
}));

test("the hook admits only the account and room that were joined", () => withHarness(async (h) => {
  const hook = await h.renderHook({ roomId: "room-1" });
  await h.act(() => hook.current().join());
  assert.equal(hook.current().isAdmitted, true);
  assert.deepEqual(h.f.broadcast, { room: "room-1", canPublish: true });

  await h.setAccount("account-b");
  assert.equal(hook.current().isAdmitted, false, "admission belongs to the account that joined");
  assert.deepEqual(h.f.broadcast, { room: undefined, canPublish: false });

  await h.setAccount("account-a");
  await h.act(() => hook.current().join());
  await hook.rerender({ roomId: "room-2" });
  assert.equal(hook.current().isAdmitted, false, "admission belongs to the room that was joined");
  assert.equal(h.f.broadcast.room, undefined);

  await h.setAccount(null);
  await h.act(() => hook.current().join());
  assert.equal(hook.current().isAdmitted, false, "a successful join without a signed-in owner is not admission");
  assert.deepEqual(h.f.broadcast, { room: undefined, canPublish: false });
  await hook.unmount();
}));

test("leaving through the hook invalidates a join still in flight", () => withHarness(async (h) => {
  const hook = await h.renderHook({ roomId: "room-1" });
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  let joined: Promise<boolean> | undefined;
  await h.act(() => { joined = hook.current().join(); });
  await h.act(() => hook.current().leave());
  assert.ok(count(h, "media.end") >= 1, "leave ends media");
  await h.act(() => pending.resolve(h.f.joinResponse("room-1", false)));
  assert.equal(await joined, false);
  assert.equal(hook.current().isAdmitted, false, "a late join response cannot readmit after leave");
  assert.equal(h.f.broadcast.room, undefined);
  await hook.unmount();
}));

test("an admitted room keeps media through an hour without any legacy token refresh", () => withHarness(async (h) => {
  await h.enterRoom();
  const ends = count(h, "media.end");
  await h.advance(61 * 60_000);
  const videoCalls = h.f.calls.filter((call: any) => call.name.startsWith("videoApi.")).map((call: any) => call.name);
  assert.deepEqual([...new Set(videoCalls)].sort(), ["videoApi.joinRoom", "videoApi.subscribeToMembers", "videoApi.subscribeToRoomEvents"]);
  assert.equal(count(h, "videoApi.joinRoom"), 1);
  assert.equal(count(h, "media.end"), ends);
  assert.equal(h.f.broadcast.room, h.f.roomId);
}));

test("a guest Leave ends media, queues the presence leave for this account and returns to the list", () => withHarness(async (h) => {
  await h.enterRoom();
  await h.press("Leave Lynk");
  assert.ok(count(h, "media.end") >= 1);
  assert.equal(h.f.broadcast.room, undefined, "admission is cleared");
  const [leave] = h.f.callsTo("sneakyLynkApi.leaveRoom");
  assert.equal(leave.args[0], h.f.roomId);
  assert.equal(typeof leave.args[1].isCurrent, "function");
  assert.equal(leave.args[1].isCurrent(), true);
  assert.deepEqual(h.f.callsTo("router.replace").map((call: any) => call.args[0]), [LIST_ROUTE]);
  assert.equal(count(h, "sneakyLynkApi.endRoom"), 0, "a guest never ends the room");
}));

test("an authoritative room end observed after admission closes the room and stops media", () => withHarness(async (h) => {
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  await h.enterRoom();
  assert.equal(h.activeChannels("video_room_lifecycle:").length, 0, "no room-end watch before admission");
  await h.act(() => pending.resolve(h.f.joinResponse(h.f.roomId, false)));
  assert.equal(h.activeChannels("video_room_lifecycle:").length, 1);
  const ends = count(h, "media.end");
  await h.emitPostgres("video_room_lifecycle:", { status: "ended", ended_at: "2026-10-29T00:01:00Z" });
  assert.ok(count(h, "media.end") > ends);
  assert.equal(h.f.broadcast.room, undefined);
  assert.ok(h.f.toasts.some((toast: any) => toast.title === "Room Ended"));
  assert.match(h.text(), /This Lynk has ended and can't be reopened\./);
}));

test("a host's end confirmation that settles after the room unmounts does not navigate or report", () => withHarness(async (h) => {
  h.f.joinRole = "host";
  const ending = h.deferred();
  h.f.endRoomHandler = () => ending.promise;
  await h.enterRoom();
  await h.press("End Lynk options");
  assert.equal(h.f.alerts.at(-1).title, "End this Lynk?");
  await h.pressAlertButton("End for everyone");
  await h.pressAlertButton("End for everyone");
  assert.equal(count(h, "sneakyLynkApi.endRoom"), 1, "a second confirmation while leaving is ignored");
  await h.unmount();
  await h.act(() => ending.resolve({ ok: false, error: { message: "network" } }));
  assert.equal(count(h, "router.replace"), 0, "the old mount cannot navigate");
  assert.equal(h.f.toasts.filter((toast: any) => toast.title === "Couldn't close Lynk").length, 0, "the old mount cannot report");
}));

test("a host's end confirmation completes on the mount that started it", () => withHarness(async (h) => {
  h.f.joinRole = "host";
  await h.enterRoom();
  await h.press("End Lynk options");
  await h.pressAlertButton("End for everyone");
  assert.equal(count(h, "sneakyLynkApi.endRoom"), 1);
  assert.deepEqual(h.f.callsTo("router.replace").map((call: any) => call.args[0]), [LIST_ROUTE]);
}));

test("the presence roster subscription runs only while admitted", () => withHarness(async (h) => {
  const pending = h.deferred();
  h.joinWith(() => pending.promise);
  await h.enterRoom();
  assert.equal(h.activeMemberSubscriptions().length, 0, "nothing subscribes before admission");
  await h.act(() => pending.resolve(h.f.joinResponse(h.f.roomId, false)));
  await h.emitMember({ userId: "profile-bea", status: "active", displayName: "Bea", username: "bea", handRaised: false }, "INSERT");
  assert.match(h.text(), /Bea joined/);

  await h.emitPostgres("video_room_lifecycle:", { status: "ended" });
  assert.equal(h.activeMemberSubscriptions().length, 0, "room end drops every roster subscription");
  await h.unmount();
  assert.equal(h.activeMemberSubscriptions().length, 0);
}));
