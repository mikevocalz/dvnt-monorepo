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
const { createCallRoomStore } = await import("./call-room-store.ts");

test("each web call room keeps its own countdown, viewport, page and chip", () => {
  const first = createCallRoomStore({ viewport: { width: 1280, height: 720 } });
  const second = createCallRoomStore({ viewport: { width: 390, height: 844 } });
  first.getState().setAloneSecondsLeft(30);
  first.getState().setViewport({ width: 800, height: 600 });
  first.getState().moveParticipantPage((page) => page + 2);
  first.getState().setSpeakerChipArmed(true);
  assert.deepEqual(
    [first.getState().aloneSecondsLeft, first.getState().viewport, first.getState().participantPage, first.getState().speakerChipArmed],
    [30, { width: 800, height: 600 }, 2, true],
  );
  assert.deepEqual(
    [second.getState().aloneSecondsLeft, second.getState().viewport, second.getState().participantPage, second.getState().speakerChipArmed],
    [null, { width: 390, height: 844 }, 0, false],
  );
  first.getState().reset();
  assert.deepEqual(
    [first.getState().aloneSecondsLeft, first.getState().viewport, first.getState().participantPage, first.getState().speakerChipArmed],
    [null, { width: 1280, height: 720 }, 0, false],
    "reset returns to the window size the room mounted with",
  );
});
