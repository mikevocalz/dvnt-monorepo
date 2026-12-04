import assert from "node:assert/strict";
import { test } from "node:test";
import { guestCheckoutLink, requestedGuestCheckoutSection } from "./guest-checkout-link.ts";

const now = Date.parse("2026-12-04T20:00:00Z");
const eligible = { id: 42, visibility: "public", status: "active", endDate: "2026-12-05T03:00:00Z" };

test("organizers share a durable public link to the existing ticket selector", () => {
  const link = guestCheckoutLink(eligible, now);
  assert.equal(link, "https://dvntapp.live/public/events/42?section=tickets");
  assert.equal(requestedGuestCheckoutSection(new URL(link!).searchParams), true);
});

test("no guest link for restricted, unpublished, cancelled or closed events", () => {
  for (const patch of [
    { visibility: "private" }, { visibility: "link_only" }, { isHidden: true }, { nsfw: true },
    { publishAt: "2026-12-05T01:00:00Z" }, { publishAt: "invalid" },
    { status: "draft" }, { status: "cancelled" }, { status: "postponed" },
    { endDate: "2026-12-04T20:30:00Z" }, { id: "42?next=elsewhere" },
    { id: 0 }, { id: "9007199254740993" },
  ]) assert.equal(guestCheckoutLink({ ...eligible, ...patch }, now), null);
  assert.equal(guestCheckoutLink(undefined, now), null);
});

test("AFTER PLAY's existing 21+ exception is preserved without expanding it", () => {
  const event = { ...eligible, id: 133, nsfw: true, ageRestriction: "21+" };
  assert.ok(guestCheckoutLink(event, now));
  assert.equal(guestCheckoutLink({ ...event, ageRestriction: "18+" }, now), null);
  assert.equal(guestCheckoutLink({ ...event, id: 134 }, now), null);
});

test("ticket navigation is opt-in and ambiguous section parameters do nothing", () => {
  for (const query of ["", "section=reviews", "section=tickets&section=tickets", "section=tickets&section=reviews", "section=Tickets"]) {
    assert.equal(requestedGuestCheckoutSection(new URLSearchParams(query)), false);
  }
  assert.equal(requestedGuestCheckoutSection(null), false);
});
