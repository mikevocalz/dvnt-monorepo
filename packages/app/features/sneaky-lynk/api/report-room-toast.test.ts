/**
 * node --test packages/app/features/sneaky-lynk/api/report-room-toast.test.ts
 *
 * App and web show the same report toast, worded from 04-glossary.md, and a
 * server error message never reaches the person.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { reportRoomToast } from "./report-room-toast.ts";

test("a filed report says it was sent", () => {
  assert.deepEqual(reportRoomToast({ ok: true }), {
    type: "success",
    title: "Report sent",
    message: "Our safety team will review this Lynk.",
  });
});

test("a signed-out reporter is asked to sign in", () => {
  assert.deepEqual(reportRoomToast({ ok: false, reason: "signed_out" }), {
    type: "error",
    title: "Report not sent",
    message: "Sign in to report this Lynk.",
  });
});

test("a server failure shows the glossary line, not the server text", () => {
  const toast = reportRoomToast({ ok: false, reason: "failed" });
  assert.deepEqual(toast, {
    type: "error",
    title: "Report not sent",
    message: "Check your connection and try again.",
  });
  for (const retired of ["Report Failed", "Report Submitted", "Sign In Required", "this room"]) {
    assert.ok(!`${toast.title} ${toast.message}`.includes(retired));
  }
});
