import { test } from "node:test";
import assert from "node:assert/strict";
import { createGuestCheckoutSheetStore } from "./guest-checkout-sheet-store.ts";

test("two guest checkout sheets keep separate email drafts and errors", () => {
  const first = createGuestCheckoutSheetStore();
  const second = createGuestCheckoutSheetStore();
  first.getState().setEmail("ana@example.com");
  first.getState().setFormError("Enter your full name");
  first.getState().setSubmitting(true);
  const s = second.getState();
  assert.deepEqual([s.email, s.formError, s.submitting], ["", null, false]);
});
