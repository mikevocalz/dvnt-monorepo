import { test } from "node:test";
import assert from "node:assert/strict";
import { createWebPushCardStore } from "./web-push-card-store.ts";

test("each WebPushCard instance keeps its own status, seeded from its first render", () => {
  const a = createWebPushCardStore("default");
  const b = createWebPushCardStore("granted");
  assert.equal(a.getState().status, "default");
  assert.equal(b.getState().status, "granted");
  a.getState().setStatus("busy");
  assert.equal(a.getState().status, "busy");
  assert.equal(b.getState().status, "granted");
  a.getState().setStatus("error");
  b.getState().setStatus("denied");
  assert.equal(a.getState().status, "error");
  assert.equal(b.getState().status, "denied");
});
