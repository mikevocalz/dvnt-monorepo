import { test } from "node:test";
import assert from "node:assert/strict";
import { createCountdownStore } from "./countdown-store.ts";

test("each countdown starts from its own seed and ticks independently", () => {
  const eventStart = createCountdownStore<{ status: string }>({ status: "countdown" });
  const saleStart = createCountdownStore<string | null>(null);
  const otherSale = createCountdownStore<string | null>("2d 1h 0m");
  eventStart.getState().setValue({ status: "live" });
  saleStart.getState().setValue("now");
  assert.deepEqual(eventStart.getState().value, { status: "live" });
  assert.equal(saleStart.getState().value, "now");
  assert.equal(otherSale.getState().value, "2d 1h 0m");
});
