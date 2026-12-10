import { test } from "node:test";
import assert from "node:assert/strict";
import { calendarEventKey, isCalendarEventAdded } from "./calendar-key.ts";

test("the event card and a ticket for the same event share one calendar key", () => {
  assert.equal(calendarEventKey(42), calendarEventKey("42"));
  const addedFromCard = { [calendarEventKey(42)]: "cal-1" };
  assert.equal(isCalendarEventAdded(addedFromCard, "42", ["ticket-abc"]), true, "the ticket sees the card's entry");
  assert.equal(isCalendarEventAdded(addedFromCard, 43), false, "other events are not affected");
});

test("an entry stored under a ticket id before the shared key still counts", () => {
  assert.equal(isCalendarEventAdded({ "ticket-abc": "cal-2" }, 42, ["ticket-abc"]), true);
  assert.equal(isCalendarEventAdded({ "ticket-abc": "cal-2" }, 42), false, "the card has no ticket id to check");
});
