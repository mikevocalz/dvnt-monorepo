import assert from "node:assert/strict";
import { test } from "node:test";
import { shouldResumeEventPaymentCart, shouldShowGuestEventCheckout, webEventPurchaseLogin, webEventPurchaseRoute } from "./web-event-purchase-route.ts";

const publicEvent = { visibility: "public", nsfw: false };

test("signed-out adults-only listings route to sign-in instead of the guest quote", () => {
  assert.equal(webEventPurchaseRoute(false, { ...publicEvent, nsfw: true }), "sign-in");
  assert.equal(webEventPurchaseRoute(true, { ...publicEvent, nsfw: true }), "member");
});

test("eligible public event buyers still get guest checkout or member checkout as before", () => {
  assert.equal(webEventPurchaseRoute(false, publicEvent), "guest");
  assert.equal(webEventPurchaseRoute(true, publicEvent), "member");
});

test("private, link-only, hidden, unresolved and scheduled events never open guest checkout", () => {
  const now = Date.parse("2026-12-04T12:00:00Z");
  for (const event of [
    undefined, {}, { visibility: "private" }, { visibility: "link_only" },
    { ...publicEvent, isHidden: true },
    { ...publicEvent, publishAt: "2026-12-05T12:00:00Z" },
    { ...publicEvent, publishAt: "invalid" },
  ]) assert.equal(webEventPurchaseRoute(false, event, now), "sign-in");
  assert.equal(webEventPurchaseRoute(false, { ...publicEvent, publishAt: "2026-12-04T12:00:00Z" }, now), "guest");
});

test("login returns to the member event with ticketing context and no unrelated redirects", () => {
  const params = new URLSearchParams("ref=HOST10&promo=SAVE5&serviceTier=fixture-ticket&next=https://other.test");
  const login = new URL(webEventPurchaseLogin("42", params), "https://dvnt.example");
  assert.equal(login.pathname, "/auth/login");
  assert.equal(login.searchParams.get("returnTo"), "/feed/events/42?ref=HOST10&promo=SAVE5&serviceTier=fixture-ticket");
  assert.equal(webEventPurchaseLogin("42", new URLSearchParams("ref=A&ref=B")), "/auth/login?returnTo=%2Ffeed%2Fevents%2F42");
  assert.equal(webEventPurchaseLogin("//other.test", params), "/auth/login");
});

test("an old guest sheet cannot cover member checkout or persist across event navigation", () => {
  assert.equal(shouldShowGuestEventCheckout(true, "guest", "42", "42"), true);
  assert.equal(shouldShowGuestEventCheckout(true, "member", "42", "42"), false);
  assert.equal(shouldShowGuestEventCheckout(true, "sign-in", "42", "42"), false);
  assert.equal(shouldShowGuestEventCheckout(true, "guest", "43", "42"), false);
  assert.equal(shouldShowGuestEventCheckout(false, "guest", "42", "42"), false);
});

test("a previous event’s paying cart cannot hijack a new purchase", () => {
  const oldCart = { eventId: "90", status: "paying", paymentIntentId: "fixture-intent" };
  assert.equal(shouldResumeEventPaymentCart(oldCart, "133"), false);
  assert.equal(shouldResumeEventPaymentCart(oldCart, "90"), true);
  assert.equal(shouldResumeEventPaymentCart({ ...oldCart, status: "abandoned" }, "90"), false);
  assert.equal(shouldResumeEventPaymentCart({ ...oldCart, status: "completed" }, "90"), false);
  assert.equal(shouldResumeEventPaymentCart(null, "133"), false);
});

test("only published, public AFTER PLAY with its 21+ setting has the Spicy guest ticket entry", () => {
  const event = { ...publicEvent, nsfw: true, id: 133, ageRestriction: "21+" };
  assert.equal(webEventPurchaseRoute(false, event), "guest");
  assert.equal(webEventPurchaseRoute(true, event), "member");
  for (const changed of [{ id: 134 }, { ageRestriction: "18+" }, { isHidden: true }, { visibility: "private" }]) {
    assert.equal(webEventPurchaseRoute(false, { ...event, ...changed }), "sign-in");
  }
});
