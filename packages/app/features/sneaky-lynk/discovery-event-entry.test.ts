import assert from "node:assert/strict";
import { test } from "node:test";
import { discoveryEventEntry } from "./discovery-event-entry.ts";

test("a live Sneaky Lynk event opens its event page: buy without a ticket, view with one", () => {
  assert.deepEqual(discoveryEventEntry({ eventId: 42, sneakyLynkEvent: true, ticketRequired: true }),
    { eventId: 42, actionLabel: "Get tickets", visibilityLabel: "Ticketed event" });
  assert.equal(discoveryEventEntry({ eventId: 42, sneakyLynkEvent: true, ticketRequired: false })?.actionLabel, "View event");
});

test("ordinary Lynks and other events' rooms still open the room", () => {
  assert.equal(discoveryEventEntry({}), null);
  assert.equal(discoveryEventEntry({ eventId: 42 }), null, "an in-person event's companion Lynk");
  assert.equal(discoveryEventEntry({ eventId: 42, sneakyLynkEvent: false, ticketRequired: true }), null);
});

test("a Sneaky Lynk event without a usable event id is not routed anywhere invented", () => {
  for (const eventId of [undefined, 0, -1, 1.5, Number.NaN]) {
    assert.equal(discoveryEventEntry({ eventId, sneakyLynkEvent: true }), null);
  }
});
