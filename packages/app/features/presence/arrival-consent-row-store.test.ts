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
const { createArrivalConsentRowStore } = await import("./arrival-consent-row-store.ts");

test("one ticket's consent change in flight never disables another ticket's switch", () => {
  const first = createArrivalConsentRowStore();
  const second = createArrivalConsentRowStore();
  first.getState().setBusy(true);
  assert.equal(first.getState().busy, true);
  assert.equal(second.getState().busy, false);
  first.getState().reset();
  assert.equal(first.getState().busy, false);
});
