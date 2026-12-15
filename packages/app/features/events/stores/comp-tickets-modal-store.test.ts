import { test } from "node:test";
import assert from "node:assert/strict";
import { createCompTicketsModalStore } from "./comp-tickets-modal-store.ts";

test("two comp modals keep separate drafts", () => {
  const first = createCompTicketsModalStore();
  const second = createCompTicketsModalStore();
  first.getState().setTiers([{ id: "ga", name: "GA" }]);
  first.getState().setTierId("ga");
  first.getState().setQuantity(3);
  first.getState().setRecipientsRaw("@ana");
  first.getState().setNote("Thanks for coming");
  first.getState().setSending(true);
  const s = second.getState();
  assert.deepEqual(
    [s.tiers, s.tierId, s.quantity, s.recipientsRaw, s.note, s.sending, s.result],
    [null, null, 1, "", "", false, null],
  );
});

test("a picked number is appended after a comma, or starts an empty list", () => {
  const store = createCompTicketsModalStore();
  store.getState().appendRecipient("+15550100");
  assert.equal(store.getState().recipientsRaw, "+15550100");
  store.getState().setRecipientsRaw("@ana  ");
  store.getState().appendRecipient("+15550101");
  assert.equal(store.getState().recipientsRaw, "@ana, +15550101");
  store.getState().setRecipientsRaw("   ");
  store.getState().appendRecipient("+15550102");
  assert.equal(store.getState().recipientsRaw, "+15550102");
});

test("reopening clears the form but leaves an in-flight send flag alone", () => {
  const store = createCompTicketsModalStore();
  store.getState().setTiers([{ id: "ga", name: "GA" }]);
  store.getState().setTierId("ga");
  store.getState().setQuantity(2);
  store.getState().setRecipientsRaw("@ana");
  store.getState().setNote("hi");
  store.getState().setSending(true);
  store.getState().resetForOpen();
  const s = store.getState();
  assert.deepEqual(
    [s.tiers, s.tierId, s.quantity, s.recipientsRaw, s.note, s.result, s.sending],
    [null, null, 1, "", "", null, true],
  );
});
