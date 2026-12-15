// useVideoRoom, every participant row and the ban dialog create their store
// once per mounted instance. Two instances never share state; reset() restores
// the first-render values.
import test, { after } from "node:test";
import * as nodeModule from "node:module";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";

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
const { createVideoRoomSessionStore } = await import("./video-room-session-store.ts");
const { createParticipantRowStore } = await import("./participant-row-store.ts");
const { createBanDurationStore } = await import("./ban-duration-store.ts");

test("participant rows open their actions independently", () => {
  const first = createParticipantRowStore();
  const second = createParticipantRowStore();
  first.getState().setShowActions(true);
  assert.equal(first.getState().showActions, true);
  assert.equal(second.getState().showActions, false);
  first.getState().reset();
  assert.equal(first.getState().showActions, false);
});

test("ban durations are per dialog", () => {
  const first = createBanDurationStore();
  const second = createBanDurationStore();
  first.getState().setDuration(60);
  assert.equal(first.getState().duration, 60);
  assert.equal(second.getState().duration, undefined, "undefined is a permanent ban");
  first.getState().reset();
  assert.equal(first.getState().duration, undefined);
});

test("each useVideoRoom call owns its admission and roster readiness", () => {
  const first = createVideoRoomSessionStore();
  const second = createVideoRoomSessionStore();
  const members = [{ userId: "a", role: "participant", status: "active" }] as never;
  first.getState().setAdmittedKey("k1");
  first.getState().beginRoster("k1");
  first.getState().syncRoster("k1", members);
  assert.equal(first.getState().members, members);
  assert.deepEqual(first.getState().roster, { key: "k1", ready: true, error: false });
  assert.equal(second.getState().admittedKey, null);
  assert.deepEqual(second.getState().members, []);
  assert.deepEqual(second.getState().roster, { key: "", ready: false, error: false });

  first.getState().failRoster("k1");
  assert.deepEqual(first.getState().roster, { key: "k1", ready: true, error: true }, "a later failure keeps readiness");
  first.getState().failRoster("k2");
  assert.deepEqual(first.getState().roster, { key: "k2", ready: false, error: true }, "another admission's failure is not ready");
  first.getState().beginRoster("k3");
  assert.deepEqual(first.getState().roster, { key: "k3", ready: false, error: false });
  first.getState().reset();
  assert.equal(first.getState().admittedKey, null);
  assert.deepEqual(first.getState().members, []);
});
