// The native call screen's surfaces each create their store once per mount.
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
const { createVisibilityStore } = await import("./visibility-store.ts");
const { createAloneCountdownStore } = await import("./alone-countdown-store.ts");
const { createGroupCallStageStore } = await import("./group-call-stage-store.ts");

test("the control dock and the dev HUD hide independently and reset to their own start", () => {
  const dock = createVisibilityStore(true);
  const hud = createVisibilityStore(true);
  const hidden = createVisibilityStore(false);
  dock.getState().setVisible(false);
  assert.equal(dock.getState().visible, false);
  assert.equal(hud.getState().visible, true);
  dock.getState().reset();
  assert.equal(dock.getState().visible, true);
  hidden.getState().setVisible(true);
  hidden.getState().reset();
  assert.equal(hidden.getState().visible, false);
});

test("alone countdowns and stage pages are per call screen", () => {
  const first = createAloneCountdownStore();
  const second = createAloneCountdownStore();
  first.getState().setAloneSecondsLeft(60);
  assert.equal(first.getState().aloneSecondsLeft, 60);
  assert.equal(second.getState().aloneSecondsLeft, null);
  first.getState().reset();
  assert.equal(first.getState().aloneSecondsLeft, null);

  const stageA = createGroupCallStageStore();
  const stageB = createGroupCallStageStore();
  stageA.getState().setPage(2);
  stageA.getState().setSpeakerChip({ page: 1, text: "Ann is speaking" });
  assert.equal(stageB.getState().page, 0);
  assert.equal(stageB.getState().speakerChip, null);
  stageA.getState().reset();
  assert.equal(stageA.getState().page, 0);
  assert.equal(stageA.getState().speakerChip, null);
});
