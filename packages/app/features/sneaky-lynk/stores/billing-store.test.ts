import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { URL } from "node:url";
import { CHECKOUT_REFUSAL_COPY, useSneakyBillingStore } from "./billing-store.ts";

test("a retry of the same plan reuses its request id; a new attempt gets a new one", () => {
  const store = useSneakyBillingStore.getState();
  store.endCheckoutAttempt();
  const first = store.checkoutRequestId("host_50");
  assert.match(first, /^[A-Za-z0-9_-]{8,64}$/, "the server accepts the id");
  assert.equal(useSneakyBillingStore.getState().checkoutRequestId("host_50"), first);
  const other = useSneakyBillingStore.getState().checkoutRequestId("host_25");
  assert.notEqual(other, first, "another plan is another attempt");
  useSneakyBillingStore.getState().endCheckoutAttempt();
  assert.notEqual(useSneakyBillingStore.getState().checkoutRequestId("host_25"), other);
});

test("both web checkout callers send the request id and show the server's refusal codes", () => {
  assert.ok(CHECKOUT_REFUSAL_COPY.subscription_payment_pending);
  assert.ok(CHECKOUT_REFUSAL_COPY.already_subscribed);
  for (const copy of Object.values(CHECKOUT_REFUSAL_COPY)) {
    assert.doesNotMatch(copy.title + copy.body, /!/);
  }
  const fn = readFileSync(new URL("../../../../../apps/mobile/supabase/functions/sneaky-billing-checkout/index.ts", import.meta.url), "utf8");
  for (const code of Object.keys(CHECKOUT_REFUSAL_COPY)) assert.match(fn, new RegExp(`code: "${code}"`));
  for (const rel of ["../components/SneakySubscriptionModal.tsx", "../screens/billing.web.tsx"]) {
    const source = readFileSync(new URL(rel, import.meta.url), "utf8");
    assert.match(source, /body: \{ plan_id: planId, request_id: requestId \}/, rel);
    assert.match(source, /CHECKOUT_REFUSAL_COPY\[data\.code\]/, rel);
  }
});
