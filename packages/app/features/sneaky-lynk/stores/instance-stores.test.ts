// The Sneaky Lynk room's components and hooks each create their store once per
// mounted instance (rows, tiles, bubbles, every hook call). These tests create
// two instances of every factory and prove that each action changes only the
// instance it was called on, and that reset() restores the first-render values.
import test, { after } from "node:test";
import * as nodeModule from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import type { StoreApi } from "zustand/vanilla";
import type { Size } from "./measured-size-store.ts";

// Resolve the real Zustand package from the workspace or CI's isolated tools.
// createRequire honors NODE_PATH; ESM resolution alone does not.
const requireDep = nodeModule.createRequire(import.meta.url);
const zustandUrls: Record<string, string> = Object.fromEntries(["zustand", "zustand/vanilla"].map((name) => [name, pathToFileURL(requireDep.resolve(name)).href]));
const zustandHooks = (nodeModule as any).registerHooks({
  resolve(specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) {
    return specifier in zustandUrls ? { url: zustandUrls[specifier], shortCircuit: true } : next(specifier, context);
  },
});
after(() => zustandHooks.deregister());
const { createRoomMembersStore } = await import("./room-members-store.ts");
const { createRoomEntryScopeStore } = await import("./room-entry-scope-store.ts");
const { createMediaDevicesStore } = await import("./media-devices-store.ts");
const { createRoomChatStore } = await import("./room-chat-store.ts");
const { createFullRoomRetryStore } = await import("./full-room-retry-store.ts");
const { createEventLynkWaitStore, NO_EVENT } = await import("./event-lynk-wait-store.ts");
const { createRoomReactionsStore } = await import("./room-reactions-store.ts");
const { createCameraPreviewStore } = await import("./camera-preview-store.ts");
const { createMicrophoneTestStore } = await import("./microphone-test-store.ts");
const { createRoomSessionStore } = await import("./room-session-store.ts");
const { createGenesisRoomAdmissionStore } = await import("./genesis-room-admission-store.ts");
const { createWebRoomStore } = await import("./web-room-store.ts");
const { createWebRoomEntryStore } = await import("./web-room-entry-store.ts");
const { createParticipantActionsStore } = await import("./participant-actions-store.ts");
const { createSquareAvatarStore } = await import("./square-avatar-store.ts");
const { createChatPanelStore } = await import("./chat-panel-store.ts");
const { createParticipantsPanelStore } = await import("./participants-panel-store.ts");
const { createChatSheetStore, createCommentBubbleStore, createThreadItemStore } = await import("./chat-sheet-store.ts");
const { createSpeechHoldStore } = await import("./speech-hold-store.ts");
const { createMeasuredSizeStore } = await import("./measured-size-store.ts");
const { createDisclosureStore } = await import("./disclosure-store.ts");
const { createVideoTileStore } = await import("./video-tile-store.ts");
const { createRoomHeaderStore } = await import("./room-header-store.ts");
const { createPrejoinPreviewStore } = await import("./prejoin-preview-store.ts");
const { createRoomConnectionNoticeStore } = await import("./room-connection-notice-store.ts");
const { createParticipantActionsSheetStore } = await import("./participant-actions-sheet-store.ts");
const { createStripePlanPickerStore } = await import("./stripe-plan-picker-store.ts");

const data = <T extends object>(store: StoreApi<T>) =>
  Object.fromEntries(Object.entries(store.getState()).filter(([, value]) => typeof value !== "function"));

/** Runs `act` on one of two fresh instances; the other must keep its initial data. */
function assertIsolated<T extends { reset: () => void }>(name: string, create: () => StoreApi<T>, act: (state: T) => void) {
  const changed = create();
  const untouched = create();
  const initial = data(untouched);
  act(changed.getState());
  assert.notDeepEqual(data(changed), initial, `${name}: the action changes its own instance`);
  assert.deepEqual(data(untouched), initial, `${name}: the other instance keeps its state`);
  changed.getState().reset();
  assert.deepEqual(data(changed), initial, `${name}: reset restores the initial state`);
}

const member = (userId: string) => ({ userId, role: "participant", status: "active" }) as never;
const comment = (id: number, body = "hi") => ({ id, roomId: "room", authorId: "a", body, createdAt: "2026-12-14T00:00:00Z" }) as never;
const stream = (id: string) => ({ id }) as unknown as MediaStream;

test("every per-instance store keeps two instances apart and resets", () => {
  assertIsolated("room members", createRoomMembersStore, (s) => s.sync("k", [member("a")]));
  assertIsolated("room entry scope", createRoomEntryScopeStore, (s) => s.setInitializedScope("scope"));
  assertIsolated("media devices", createMediaDevicesStore, (s) => { s.setError("no"); s.bumpRevision(); });
  assertIsolated("room chat", createRoomChatStore, (s) => s.open("k"));
  assertIsolated("full room retry", createFullRoomRetryStore, (s) => { s.setEnabled(true); s.setCooldownSeconds(3); });
  assertIsolated("event wait", createEventLynkWaitStore, (s) => { s.setStatus("waiting"); s.setEvent({ ticketIsSeat: true, startsAt: null, sneakyLynkEvent: true }); });
  assertIsolated("room reactions", createRoomReactionsStore, (s) => s.enqueue({ id: "r1" } as never, 6));
  assertIsolated("camera preview", () => createCameraPreviewStore(false), (s) => { s.setPreview({ state: "error", stream: null, message: "x" }); s.bumpRevision(); });
  assertIsolated("microphone test", createMicrophoneTestStore, (s) => { s.setRequested(true); s.updateResult((r) => ({ ...r, level: 0.5 })); });
  assertIsolated("room session", createRoomSessionStore, (s) => s.advance((session) => ({ ...session, state: "joining" })));
  assertIsolated("genesis admission", () => createGenesisRoomAdmissionStore({ scope: "s", foreground: true }), (s) => {
    s.bumpAccountEpoch(); s.setLeaving(true); s.setConnectionStatus("connected");
  });
  assertIsolated("web room", () => createWebRoomStore({ pageActive: true }), (s) => {
    s.setAdmission({ owner: "acct", user: { id: "u" } as never }); s.bumpJoinAttempt(); s.setModerationPending(new Set(["u"]));
  });
  assertIsolated("web room entry", createWebRoomEntryStore, (s) => { s.bumpAccountGeneration(); s.bumpLookupAttempt(); s.setLookupFailed(true); });
  assertIsolated("participant actions", createParticipantActionsStore, (s) => { s.setPending(new Set(["u"])); s.setError("x"); });
  assertIsolated("square avatar", createSquareAvatarStore, (s) => s.setFailedUri("https://example.test/a.png"));
  assertIsolated("chat panel", createChatPanelStore, (s) => { s.setSending(true); s.setEmojiOpen(true); s.setHasNewMessages(true); });
  assertIsolated("participants panel", createParticipantsPanelStore, (s) => s.setSearch("ann"));
  assertIsolated("chat sheet", createChatSheetStore, (s) => { s.setInputText("hello"); s.addNewMessages(2); s.setTyping("u", "Ann"); });
  assertIsolated("comment bubble", createCommentBubbleStore, (s) => s.toggleReactionPicker());
  assertIsolated("thread item", createThreadItemStore, (s) => s.setShowReplies(false));
  assertIsolated("speech hold", createSpeechHoldStore, (s) => s.hold(() => ({ main: "a", chip: null, recent: ["a"] })));
  assertIsolated("measured size", () => createMeasuredSizeStore<Size>({ width: 0, height: 0 }), (s) => s.measure(320, 180));
  assertIsolated("disclosure", createDisclosureStore, (s) => s.toggle());
  assertIsolated("video tile", createVideoTileStore, (s) => s.setPlaybackBlocked(true));
  assertIsolated("room header", createRoomHeaderStore, (s) => { s.toggle(); s.setPlacement({ top: 10, left: 20, maxHeight: 300 }); });
  assertIsolated("prejoin preview", createPrejoinPreviewStore, (s) => s.setPlayback({ stream: stream("a"), state: "playing" }));
  assertIsolated("connection notice", createRoomConnectionNoticeStore, (s) => { s.setRetrying(true); s.setTakingLonger(true); });
  assertIsolated("participant actions sheet", createParticipantActionsSheetStore, (s) => s.setError({ key: "k", message: "x" }));
  assertIsolated("stripe plan picker", createStripePlanPickerStore, (s) => { s.setSelectedPlan("host_50"); s.setLoadingPlanId("host_50"); });
});

test("roster refresh failures keep the same room's last good roster and drop another room's", () => {
  const store = createRoomMembersStore();
  const members = [member("a")];
  store.getState().begin("room-a");
  store.getState().sync("room-a", members);
  store.getState().fail("room-a");
  assert.deepEqual(store.getState().snapshot, { key: "room-a", members, error: true, ready: true });
  store.getState().fail("room-b");
  assert.deepEqual(store.getState().snapshot, { key: "room-b", members: [], error: true, ready: false });
  const before = store.getState().snapshot;
  store.getState().sync("room-b", members);
  store.getState().sync("room-b", members);
  assert.notEqual(store.getState().snapshot, before, "each delivery is a new snapshot, even with the same members array");
});

test("chat timelines settle their own pending comment and never show another key's", () => {
  const store = createRoomChatStore();
  store.getState().open("k1");
  assert.equal(store.getState().timeline.loading, true);
  store.getState().addPending("k1", comment(-1, "draft"));
  store.getState().settlePending(-1, null);
  assert.deepEqual(store.getState().timeline.comments, [], "an unsaved comment is dropped");
  assert.equal(store.getState().sendFailure, true);
  store.getState().addPending("k2", comment(-2));
  assert.deepEqual(store.getState().timeline.comments.map((c) => c.id), [-2], "another key starts its own timeline");
  assert.equal(store.getState().sendFailure, false);
  store.getState().open("");
  assert.equal(store.getState().timeline.loading, false, "no key, nothing to load");
});

test("reactions keep at most the cap, oldest first out", () => {
  const store = createRoomReactionsStore();
  for (const id of ["1", "2", "3"]) store.getState().enqueue({ id } as never, 2);
  assert.deepEqual(store.getState().reactions.map((r) => r.id), ["2", "3"]);
  store.getState().remove("2");
  assert.deepEqual(store.getState().reactions.map((r) => r.id), ["3"]);
});

test("first-render values come from the factory, per instance", () => {
  assert.equal(createCameraPreviewStore(true).getState().preview.state, "requesting");
  assert.equal(createCameraPreviewStore(false).getState().preview.state, "off");
  const enabled = createCameraPreviewStore(true);
  enabled.getState().setPreview({ state: "off", stream: null, message: null });
  enabled.getState().reset();
  assert.equal(enabled.getState().preview.state, "requesting", "reset returns to this instance's first value");
  assert.equal(createWebRoomStore({ pageActive: false }).getState().pageActive, false);
  assert.equal(createGenesisRoomAdmissionStore({ scope: "x", foreground: false }).getState().foreground, false);
  assert.equal(createGenesisRoomAdmissionStore({ scope: "x", foreground: true }).getState().admission.scope, "x");
});

test("unchanged values keep their identity so readers do not re-render", () => {
  const sizes = createMeasuredSizeStore<Size | null>(null);
  sizes.getState().measure(10, 20);
  const measured = sizes.getState().size;
  sizes.getState().measure(10, 20);
  assert.equal(sizes.getState().size, measured);
  const wait = createEventLynkWaitStore();
  const event = { ticketIsSeat: true, startsAt: "2026-12-14T20:00:00Z", sneakyLynkEvent: true };
  wait.getState().setEvent(event);
  wait.getState().setEvent({ ...event });
  assert.equal(wait.getState().event, event);
  wait.getState().setEvent(NO_EVENT);
  assert.equal(wait.getState().event, NO_EVENT);
  const holds = createSpeechHoldStore();
  const before = holds.getState().held;
  holds.getState().hold((current) => current);
  assert.equal(holds.getState().held, before);
});

test("chat sheet: sent text clears only if unchanged, reactions toggle per user, typing expires per sender", () => {
  const store = createChatSheetStore();
  store.getState().setInputText("hello ");
  store.getState().clearSentText("hello");
  assert.equal(store.getState().inputText, "");
  store.getState().setInputText("hello again");
  store.getState().clearSentText("hello");
  assert.equal(store.getState().inputText, "hello again", "text typed while sending stays");
  const reaction = { emoji: "❤️", userId: "u", username: "u" };
  store.getState().toggleReaction(1, reaction);
  store.getState().toggleReaction(1, { ...reaction, userId: "v" });
  assert.equal(store.getState().commentReactions[1].length, 2);
  store.getState().toggleReaction(1, reaction);
  assert.deepEqual(store.getState().commentReactions[1].map((r) => r.userId), ["v"]);
  store.getState().setTyping("a", "Ann");
  store.getState().setTyping("b", "Bo");
  store.getState().clearTyping("a");
  assert.deepEqual(store.getState().typingUsers, { b: "Bo" });
  store.getState().clearAllTyping();
  assert.deepEqual(store.getState().typingUsers, {});
});

test("prejoin playback is forgotten only for the stream being reattached", () => {
  const store = createPrejoinPreviewStore();
  const a = stream("a");
  store.getState().setPlayback({ stream: a, state: "playing" });
  store.getState().clearPlaybackFor(stream("b"));
  assert.equal(store.getState().playback?.stream, a);
  store.getState().clearPlaybackFor(a);
  assert.equal(store.getState().playback, null);
});
