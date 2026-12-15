import test from "node:test";
import assert from "node:assert/strict";
import { useCheckoutReplacementStore } from "./checkout-replacement-store.ts";

test("payment status for one successor order never shows on another", () => {
  const store = useCheckoutReplacementStore.getState();
  store.reset();
  store.setPaymentLocked("order-a", true);
  store.setPaymentMessage("order-a", "Confirming payment and fulfillment.");
  assert.deepEqual(useCheckoutReplacementStore.getState().payment, {
    orderId: "order-a",
    message: "Confirming payment and fulfillment.",
    locked: true,
  });
  store.setPaymentMessage("order-b", "You closed the payment form.");
  assert.deepEqual(useCheckoutReplacementStore.getState().payment, {
    orderId: "order-b",
    message: "You closed the payment form.",
    locked: false,
  });
});

test("reset clears guest recovery inputs, the token flag and payment status", () => {
  const store = useCheckoutReplacementStore.getState();
  store.setGuestEmail("buyer@example.com");
  store.setGuestOrderReference("order-reference");
  store.setHasRecoveryToken(true);
  store.setPaymentLocked("order-a", true);
  store.reset();
  const state = useCheckoutReplacementStore.getState();
  assert.equal(state.guestEmail, "");
  assert.equal(state.guestOrderReference, "");
  assert.equal(state.hasRecoveryToken, false);
  assert.equal(state.payment, null);
});

test("the store has no persistence layer", () => {
  assert.equal("persist" in useCheckoutReplacementStore, false);
});
