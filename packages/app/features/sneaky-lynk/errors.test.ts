import { test } from "node:test";
import assert from "node:assert/strict";
import { classifySneakyLynkError } from "./errors.ts";

test("a room the app cannot join over its transport offers the browser instead of a retry", () => {
  const result = classifySneakyLynkError("conflict", "Open this Lynk in the latest DVNT web app", { reason: "room_media_upgrade" });
  assert.equal(result.reason, "on_web");
  assert.equal(result.title, "This Lynk is on the web");
  assert.equal(result.ctaLabel, "Open in browser");
  assert.doesNotMatch(result.body, /latest DVNT web app|room_media_upgrade/);
});

test("the old message text alone never selects the browser path", () => {
  assert.equal(classifySneakyLynkError("conflict", "Open this Lynk in the latest DVNT web app").reason, "unknown");
});
