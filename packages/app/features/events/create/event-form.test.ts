/**
 * The publish payload carries a duplicated draft's zone. Without it,
 * eventsApi.createEvent fills in the publisher's device zone, so a Los Angeles
 * event duplicated from New York was stored as New York.
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  buildEventInsert,
  becomesSneakyLynkEvent,
  defaultTierQuantity,
  hasPaidLynkAdmission,
  lynkGuestLimit,
  sneakyLynkConversionError,
  sneakyLynkEventInventoryError,
  sneakyLynkEventMaxTickets,
  type EventFormDraft,
} from "./event-form.ts";
import { deviceTimeZone } from "../../../lib/events/event-zone.ts";

const draft = (over: Partial<EventFormDraft> = {}): EventFormDraft => ({
  title: "Cookout (Copy)",
  description: "",
  eventDate: "2026-11-01T01:00:00.000Z",
  endDate: null,
  location: "Echo Park",
  locationData: null,
  isOnline: false,
  eventType: null,
  tags: [],
  visibility: "public",
  ageRestriction: "none",
  isNsfw: false,
  dressCode: "",
  doorPolicy: "",
  lineup: [],
  perks: [],
  disclaimers: "",
  youtubeUrl: "",
  attachLynkRoom: false,
  ticketingEnabled: false,
  ticketPrice: "",
  maxAttendees: "",
  ticketTiers: [],
  agreementAccepted: true,
  ...over,
});

test("a duplicated draft publishes in its source event's zone", () => {
  assert.equal(buildEventInsert(draft({ eventTz: "America/Los_Angeles" })).eventTz, "America/Los_Angeles");
});

// The timezone branch made the zone part of every insert: the wall clock is
// read in it, so a draft with no usable zone publishes in the device's zone.
test("a draft with no usable zone publishes in the device zone", () => {
  const device = deviceTimeZone();
  assert.equal(buildEventInsert(draft({ eventTz: null })).eventTz, device);
  assert.equal(buildEventInsert(draft()).eventTz, device);
  assert.equal(buildEventInsert(draft({ eventTz: "  " })).eventTz, device);
});

test("promo code templates read as plain discounts, enabled first", async () => {
  const { describePromoTemplate, sortPromoTemplates } = await import("./event-form.ts");
  const base = { ticketTierName: null, active: true };
  assert.equal(describePromoTemplate({ ...base, code: "A", discountType: "percent", discountValue: 10 }), "10% off");
  assert.equal(describePromoTemplate({ ...base, code: "B", discountType: "fixed_cents", discountValue: 500 }), "$5.00 off");
  assert.equal(
    describePromoTemplate({ ...base, code: "C", discountType: "bogo", discountValue: 0, ticketTierName: "VIP" }),
    "Buy one, get one, VIP only",
  );
  const sorted = sortPromoTemplates([
    { ...base, code: "OLD", discountType: "percent", discountValue: 5, active: false },
    { ...base, code: "SAVE", discountType: "percent", discountValue: 10 },
  ]);
  assert.deepEqual(sorted.map((p) => p.code), ["SAVE", "OLD"]);
});

test("Event Type reaches the server independently of secondary tags", () => {
  const payload = buildEventInsert(draft({ eventType: "game_night", tags: ["music"] }));
  assert.equal(payload.category, "game_night");
  assert.equal(payload.event_type, "game_night");
});


test("protected event publish payloads default attendee profiles off", () => {
  for (const eventType of ["sex_party", "virtual_session", "party"] as const) {
    for (const attachLynkRoom of [false, true]) {
      assert.equal(buildEventInsert(draft({ eventType, attachLynkRoom })).showAttendees, false);
      assert.equal(buildEventInsert(draft({ eventType, attachLynkRoom, showAttendees: null })).showAttendees, false);
      assert.equal(buildEventInsert(draft({ eventType, attachLynkRoom, showAttendees: false })).showAttendees, false);
      assert.equal(buildEventInsert(draft({ eventType, attachLynkRoom, showAttendees: true })).showAttendees, true);
    }
  }
});

test("attendee visibility accepts only literal boolean true", () => {
  for (const showAttendees of ["true", 1, {}, []]) {
    assert.equal(buildEventInsert(draft({ eventType: "sex_party", showAttendees: showAttendees as unknown as boolean })).showAttendees, false);
  }
});

test("adult categories default to Spicy even in restored Sweet drafts", () => {
  for (const eventType of ["bate_session", "sex_party", "kink_fetish_party", "glory_hole", "cruising", "cum_dump"] as const) {
    assert.equal(buildEventInsert(draft({ eventType, isNsfw: false })).nsfw, true);
  }
  assert.equal(buildEventInsert(draft({ eventType: "party", isNsfw: false })).nsfw, undefined);
});

test("age limits and the organizer’s Spicy choice are independent", () => {
  const ageLimitedParty = draft({ eventType: "party", ageRestriction: "21+", isNsfw: false });
  const sweet = buildEventInsert(ageLimitedParty);
  assert.equal(sweet.ageRestriction, "21+");
  assert.equal(sweet.nsfw, undefined);
  const spicy = buildEventInsert({ ...ageLimitedParty, isNsfw: true });
  assert.equal(spicy.ageRestriction, "21+");
  assert.equal(spicy.nsfw, true);
});

const lynkEvent = (over: Partial<EventFormDraft> = {}) =>
  draft({ isOnline: true, attachLynkRoom: true, ticketingEnabled: true, ...over });
const tier = (quantity: number, category = "admission") => ({ priceCents: 1500, quantity, category });
// The room seat cap as lynk_room_seat_cap() returns it at launch.
const CAP = 50;
const MAX = sneakyLynkEventMaxTickets(CAP);

test("the ticket limit follows the server seat cap", () => {
  assert.equal(MAX, 49);
  assert.equal(sneakyLynkEventMaxTickets(12), 11);
  assert.equal(defaultTierQuantity(lynkEvent(), 12), 11);
  assert.equal(defaultTierQuantity(lynkEvent(), undefined), null, "no guessed default before the cap is read");
  assert.equal(defaultTierQuantity(draft(), undefined), 200, "other events never need the cap");
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(11)] }), sneakyLynkEventMaxTickets(12)), null);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(12)] }), sneakyLynkEventMaxTickets(12))!, /seats 12 people including you, so it can offer up to 11 tickets/);
  assert.equal(
    sneakyLynkConversionError({ tiers: [{ quantity: 20 }], ticketsSold: 0 }, 12),
    "A Sneaky Lynk event seats 12 people including you, so it can sell up to 11 tickets. Your tiers add up to 20; lower them to 11 or fewer before making this a Sneaky Lynk event.",
  );
});

test("a Sneaky Lynk event cannot sell more tickets than its room seats", () => {
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(49)] }), MAX), null);
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(20), tier(29)] }), MAX), null);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(20), tier(30)] }), MAX)!, /add up to 50/);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(200)] }), MAX)!, /up to 49 tickets/);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(10), tier(0)] }), MAX)!, /quantity on every ticket tier/);
});

test("add-on tiers do not take seats, and the single default tier follows capacity", () => {
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(40), tier(500, "product")] }), MAX), null);
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ maxAttendees: "" }), MAX), null, "blank capacity defaults to 49");
  assert.equal(defaultTierQuantity(lynkEvent(), CAP), 49);
  assert.equal(sneakyLynkEventInventoryError(lynkEvent({ maxAttendees: "30" }), MAX), null);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ maxAttendees: "120" }), MAX)!, /Lower the capacity/);
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ maxAttendees: "lots" }), MAX)!, /whole number/);
});

test("an online RSVP Lynk uses the room ceiling rather than the generic 200 fallback", () => {
  const rsvp = lynkEvent({ ticketingEnabled: false, ticketTiers: [tier(5000)], maxAttendees: "5000" });
  assert.equal(defaultTierQuantity(rsvp, CAP), 49);
  assert.equal(sneakyLynkEventInventoryError(rsvp, MAX), null, "old paid settings are ignored");
  assert.equal(buildEventInsert(rsvp).maxAttendees, undefined, "old paid capacity does not leak into the free event");
});
test("a ticketed Lynk needs admission and interprets capacity exactly as it will save", () => {
  assert.match(sneakyLynkEventInventoryError(lynkEvent({ ticketTiers: [tier(50, "product")] }), MAX)!, /admission tier/);
  for (const quantity of ["1e1", "4.0", "0x20"]) {
    assert.match(sneakyLynkEventInventoryError(lynkEvent({ maxAttendees: quantity }), MAX)!, /whole number/);
  }
});
test("free admissions use host plan capacity, not the paid room ceiling", () => {
  for (const [participants, roomSeats] of [[5, 4], [10, 9], [20, 19], [25, 24], [50, 49]]) {
    assert.equal(lynkGuestLimit(participants), roomSeats);
    const free = lynkEvent({ ticketPrice: "0", maxAttendees: String(roomSeats) });
    assert.equal(hasPaidLynkAdmission(free), false);
    assert.equal(sneakyLynkEventInventoryError(free, roomSeats), null);
    assert.match(sneakyLynkEventInventoryError({ ...free, maxAttendees: String(roomSeats + 1) }, roomSeats)!, /Lower the capacity/);
  }
  assert.equal(lynkGuestLimit(undefined), null);
  assert.equal(lynkGuestLimit(1), null);
  assert.equal(hasPaidLynkAdmission(lynkEvent({ ticketPrice: "10" })), true);
  assert.equal(hasPaidLynkAdmission(lynkEvent({ ticketTiers: [tier(20, "product"), { ...tier(5), priceCents: 0 }] })), false);
});

test("every other event keeps its ticket rules", () => {
  for (const other of [
    draft({ ticketingEnabled: true, ticketTiers: [tier(5000)] }),
    lynkEvent({ isOnline: false, ticketTiers: [tier(5000)] }),
    lynkEvent({ attachLynkRoom: false, ticketTiers: [tier(5000)] }),
  ]) {
    assert.equal(sneakyLynkEventInventoryError(other, MAX), null);
    assert.equal(defaultTierQuantity(other, CAP), 200);
  }
});

test("only an edit that makes an event a Sneaky Lynk event counts as a conversion", () => {
  const room = "11111111-1111-4111-8111-111111111111";
  const inPerson = { locationType: "physical", lynkRoomId: null };
  const online = { locationType: "virtual", lynkRoomId: null };
  const companion = { locationType: "physical", lynkRoomId: room };
  const sneaky = { locationType: "virtual", lynkRoomId: room };
  for (const before of [inPerson, online, companion, { locationType: null, lynkRoomId: null }, {}])
    assert.equal(becomesSneakyLynkEvent(before, sneaky), true);
  assert.equal(becomesSneakyLynkEvent(sneaky, { ...sneaky, lynkRoomId: "another-room" }), false, "changing rooms");
  for (const after of [inPerson, online, companion])
    for (const before of [inPerson, online, companion, sneaky])
      assert.equal(becomesSneakyLynkEvent(before, after), false);
});

test("an event already selling more than a room seats cannot be converted, and says why", () => {
  const stock = (quantity: number | null, over: { category?: string; isActive?: boolean } = {}) => ({ quantity, ...over });
  assert.equal(sneakyLynkConversionError({ tiers: [], ticketsSold: 0 }, CAP), null);
  assert.equal(sneakyLynkConversionError({ tiers: [stock(20), stock(29)], ticketsSold: 49 }, CAP), null);
  assert.equal(
    sneakyLynkConversionError({ tiers: [stock(300)], ticketsSold: 0 }, CAP),
    "A Sneaky Lynk event seats 50 people including you, so it can sell up to 49 tickets. Your tiers add up to 300; lower them to 49 or fewer before making this a Sneaky Lynk event.",
  );
  assert.match(sneakyLynkConversionError({ tiers: [stock(25), stock(25)], ticketsSold: 0 }, CAP)!, /add up to 50/);
  for (const quantity of [null, 0, 2.5])
    assert.match(sneakyLynkConversionError({ tiers: [stock(10), stock(quantity)], ticketsSold: 0 }, CAP)!, /Set a quantity on every ticket tier/);
  assert.equal(
    sneakyLynkConversionError({ tiers: [stock(49), stock(5000, { category: "product" }), stock(null, { category: "coat_check" }), stock(400, { isActive: false })], ticketsSold: 12 }, CAP),
    null,
    "add-ons and switched-off tiers take no seats",
  );
});

test("tickets already sold beyond the room are named even when the tiers have been lowered", () => {
  assert.equal(
    sneakyLynkConversionError({ tiers: [{ quantity: 49 }], ticketsSold: 120 }, CAP),
    "A Sneaky Lynk event seats 50 people including you, so it can sell up to 49 tickets. This event has already sold 120, so it can't become a Sneaky Lynk event.",
  );
  assert.match(sneakyLynkConversionError({ tiers: [{ quantity: 300 }], ticketsSold: 50 }, CAP)!, /already sold 50/, "sold tickets cannot be lowered away, so they are reported first");
});
