import { test } from "node:test";
import assert from "node:assert/strict";
import { isOpenCohostInvitation, cohostRoomRoute, cohostActivityRoute, cohostInviteErrorMessage } from "./cohost-invite-policy.ts";
import { classifySneakyLynkError, EVENT_LYNK_REFUSAL_COPY, eventLynkTooEarlyMessage } from "./errors.ts";
const now = Date.parse("2026-11-07T12:00:00Z");
test("only open, unexpired co-host invitations are actionable", () => {
  for (const room of [null, {status:"ended"}, {status:"closed"}, {status:"open",ends_at:"2026-11-07T12:00:00Z"}, {status:"open",ends_at:"invalid"}]) assert.equal(isOpenCohostInvitation(room,now),false);
  assert.equal(isOpenCohostInvitation({status:"open",ends_at:null},now),true);
  assert.equal(isOpenCohostInvitation({status:"open",ends_at:"2026-11-07T12:01:00Z"},now),true);
});
test("acceptance routes to ordinary prejoin, never asserts device consent or video", () => {
  assert.equal(cohostRoomRoute("room-a","web"),"/feed/sneaky-lynk/room/room-a");
  assert.equal(cohostRoomRoute("room-a","native"),"/(protected)/sneaky-lynk/room/room-a");
  assert.equal(cohostRoomRoute("a?viaInvite=1","web"),"/feed/sneaky-lynk/room/a%3FviaInvite%3D1");
});
test("co-host notifications open durable decisions instead of accepting", () => {
  for (const type of ["lynk_cohost_invited","lynk_cohost_accepted","lynk_cohost_declined"]) {
    assert.equal(cohostActivityRoute(type,"native"),"/(protected)/(tabs)/activity");
    assert.equal(cohostActivityRoute(type,"web"),"/feed/activity");
  }
  assert.equal(cohostActivityRoute("room_invite","web"),null);
});
test("co-host capacity failure preserves invitation", () => {
  const text=cohostInviteErrorMessage(new Error("That Lynk is full"));
  assert.match(text,/still pending/);assert.match(text,/full/);
  const taken=cohostInviteErrorMessage(new Error("This Lynk already has a co-host. Your invitation is still pending"));
  assert.match(taken,/already has a co-host/);assert.doesNotMatch(taken,/already been answered/);
  assert.doesNotMatch(cohostInviteErrorMessage(new Error("secret SQL exception")),/SQL/);
});
test("missing room is unavailable, not a fabricated host decision", () => {
  const result=classifySneakyLynkError("not_found","Room not found");
  assert.equal(result.reason,"not_found");assert.doesNotMatch(result.body,/host wrapped/);
});
test("typed expiry ends retry even without human-readable backend copy", () => {
  for (const reason of ["session_expired","room_ended"]) {
    const result=classifySneakyLynkError("conflict","",{reason});assert.equal(result.reason,"room_ended");assert.equal(result.ctaLabel,null);
  }
});
test("private access explains that sharing does not grant entry", () => {
  const result=classifySneakyLynkError("forbidden","",{reason:"invite_only"});assert.match(result.body,/shared link doesn't grant access/);
});
test("verification, bans and hosting blocks never claim all forbidden errors need invitations", () => {
  for (const reason of ["verification_required","profile_photo_required","member_banned","suspended","operator_denied","unknown"])
    assert.doesNotMatch(classifySneakyLynkError("forbidden","",{reason}).body,/Only invited|Ask the host to invite/);
});


test('event invitation cards follow the scheduled plan window and never revive ended rooms', () => {
  const room = { status: "open", created_at: "2026-11-05T12:00:00Z", ends_at: "2026-11-05T12:05:00Z" };
  const event = { status: "active", start_date: "2026-11-07T12:00:00Z", end_date: "2026-11-07T15:00:00Z" };
  assert.equal(isOpenCohostInvitation(room, now, event), true);
  assert.equal(isOpenCohostInvitation(room, now + 5 * 60_000, event), false);
  assert.equal(isOpenCohostInvitation({ ...room, status: "ended" }, now, event), false);
  assert.equal(isOpenCohostInvitation(room, now, { ...event, status: "cancelled" }), false);
  assert.equal(isOpenCohostInvitation(room, now, { ...event, start_date: null }), false);
  assert.equal(isOpenCohostInvitation(room, now, { ...event, end_date: "2026-11-07T11:59:00Z" }), false);
  assert.equal(isOpenCohostInvitation(room, now + 60 * 60_000, { ...event, end_date: null }), true,
    'existing six-hour no-end policy remains consistent');
});

test('event cohost refusals explain ticket and host-start requirements without granting access', () => {
  assert.match(cohostInviteErrorMessage(new Error("Waiting for the host to start")), /still pending/);
  assert.match(cohostInviteErrorMessage(new Error("An active admission ticket is required for this event")), /active admission ticket/);
  assert.match(cohostInviteErrorMessage(new Error("This event requires an invitation")), /invite your account to the event/);
});

// ── WS-5 Sneaky Lynk event refusals.

test("a host who starts too early is told when they can start", () => {
  const early = classifySneakyLynkError("conflict", "Too early", { reason: "too_early", opensAt: "2026-12-05T00:45:00.000Z" });
  assert.equal(early.reason, "too_early");
  assert.equal(early.title, "Too early to start");
  assert.match(early.body, /^You can start this Lynk from .+, 15 minutes before its start time\.$/);
  assert.equal(early.ctaLabel, null);
  assert.equal(classifySneakyLynkError("conflict", "", { reason: "too_early" }).body,
    "You can start this Lynk from 15 minutes before its start time.");
  assert.equal(eventLynkTooEarlyMessage("not a date"), "You can start this Lynk from 15 minutes before its start time.");
});

test("seat refusals name the seat that is gone, never the raw reason", () => {
  const sold = classifySneakyLynkError("conflict", "event_seats_sold", { reason: "event_seats_sold" });
  assert.deepEqual([sold.reason, sold.title, sold.ctaLabel], ["forbidden", "No seat for a co-host", null]);
  assert.equal(sold.body, EVENT_LYNK_REFUSAL_COPY.event_seats_sold);
  const taken = classifySneakyLynkError("forbidden", "", { reason: "cohost_taken" });
  assert.deepEqual([taken.reason, taken.title], ["forbidden", "The co-host seat is taken"]);
  assert.equal(taken.body, EVENT_LYNK_REFUSAL_COPY.cohost_taken);
  for (const m of [sold, taken]) assert.doesNotMatch(`${m.title} ${m.body}`, /event_seats_sold|cohost_taken|\broom\b/);
});

test("co-host invitation errors map the new seat reasons from a typed reason or the message", () => {
  const typed = (reason: string) => cohostInviteErrorMessage(Object.assign(new Error("Conflict"), { reason }));
  assert.equal(typed("event_seats_sold"), EVENT_LYNK_REFUSAL_COPY.event_seats_sold);
  assert.equal(typed("cohost_taken"), EVENT_LYNK_REFUSAL_COPY.cohost_taken);
  assert.equal(cohostInviteErrorMessage(Object.assign(new Error("x"), { code: "event_seats_sold" })), EVENT_LYNK_REFUSAL_COPY.event_seats_sold);
  assert.equal(cohostInviteErrorMessage(new Error("cohost_taken")), EVENT_LYNK_REFUSAL_COPY.cohost_taken);
  // Unrelated mappings are unchanged.
  assert.match(cohostInviteErrorMessage(new Error("This Lynk already has a co-host. Your invitation is still pending")), /already has a co-host/);
  assert.match(cohostInviteErrorMessage(new Error("That Lynk is full")), /still pending/);
});

test("guest checkout's sign-in refusal reads as an instruction to sign in", () => {
  const m = classifySneakyLynkError("sign_in_required", "Sign in to buy");
  assert.deepEqual([m.reason, m.title, m.ctaLabel], ["unauthorized", "Sign in to buy a ticket", "Sign in"]);
  assert.equal(m.body, EVENT_LYNK_REFUSAL_COPY.sign_in_required);
  assert.equal(EVENT_LYNK_REFUSAL_COPY.sign_in_required,
    "Tickets for a Sneaky Lynk event belong to an account. Sign in, then get your ticket.");
});
