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
const { createLiveSurfaceStore } = await import("./live-surface-store.ts");

test("each useLiveSurface call keeps its own payload and loading state", () => {
  const first = createLiveSurfaceStore();
  const second = createLiveSurfaceStore();
  const payload = { title: "Tonight" } as never;
  first.getState().setPayload(payload);
  first.getState().setIsLoading(true);
  first.getState().setIsLiveActivityEnabled(true);
  assert.equal(first.getState().payload, payload);
  assert.deepEqual([second.getState().payload, second.getState().isLoading, second.getState().isLiveActivityEnabled], [null, false, false]);
  first.getState().reset();
  assert.deepEqual([first.getState().payload, first.getState().isLoading, first.getState().isLiveActivityEnabled], [null, false, false]);
});
