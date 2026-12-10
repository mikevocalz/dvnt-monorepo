import assert from "node:assert/strict";
import { test } from "node:test";
import { classifySneakyLynkError } from "../../errors.ts";
import { webJoinFeedback, webConnectionFeedback } from "./room-status.ts";

test("web room capacity copy offers a real manual retry, not a fake notification", () => {
  const result = webJoinFeedback(classifySneakyLynkError("conflict", "Room is full"));
  assert.equal(result.retry, true);
  assert.doesNotMatch(result.body, /notify|moment one opens|slide you/i);
});
test("join recovery does not expose backend strings or retry forbidden admission", () => {
  for (const code of ["forbidden", "unauthorized", "not_found"]) {
    const result = webJoinFeedback(classifySneakyLynkError(code, "SECRET backend details"));
    assert.equal(result.retry, false);
    assert.doesNotMatch(result.body, /SECRET/);
  }
  assert.equal(webJoinFeedback(null).retry, true);
  assert.equal(webJoinFeedback(classifySneakyLynkError("internal_error", "SECRET")).retry, true);
});
test("connection status reports connected only for live media", () => {
  assert.equal(webConnectionFeedback("live").tone, "ready");
  for (const state of ["idle", "requesting-token", "connecting", "reconnecting", "error", "ended"] as const) {
    assert.notEqual(webConnectionFeedback(state).label, "Connected");
  }
  const failure = webConnectionFeedback("error");
  assert.equal(failure.tone, "failed");
  if (failure.tone !== "failed") throw new Error("A failed media connection must have recovery guidance");
  assert.match(failure.detail, /retry audio and video/i);
  assert.match(failure.detail, /rejoin this lynk/i);
  assert.doesNotMatch(failure.detail, /automatically|retrying/i);
});

test("non-terminal transport uses the session's reconnect and weak-signal state", () => {
  assert.equal(webConnectionFeedback("connecting", "reconnecting").label, "Reconnecting");
  assert.equal(webConnectionFeedback("live", "degraded").label, "Weak connection");
  assert.equal(webConnectionFeedback("reconnecting", "connected").label, "Reconnecting");
  assert.equal(webConnectionFeedback("error", "reconnecting").label, "Disconnected");
});

test("persistent relay outage gets recovery guidance without hiding a healthy room", () => {
  assert.equal(webConnectionFeedback("reconnecting", "connected", true).tone, "failed");
  assert.equal(webConnectionFeedback("connecting", "connecting", true).tone, "failed");
  assert.equal(webConnectionFeedback("live", "connected", true).tone, "ready");
});

test("on the web a transport refusal asks for a reload, never for a browser", () => {
  const result = webJoinFeedback(classifySneakyLynkError("conflict", "x", { reason: "room_media_upgrade" }));
  assert.equal(result.title, "Reload to join");
  assert.doesNotMatch(result.body, /browser/i);
  assert.equal(result.retry, false);
});
