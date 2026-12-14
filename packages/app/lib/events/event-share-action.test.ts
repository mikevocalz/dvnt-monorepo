import test from "node:test";
import assert from "node:assert/strict";
import { eventShareDecision } from "./event-share-action.ts";

const LA = "America/Los_Angeles";
const now = Date.parse("2026-10-03T12:00:00Z");
const host = { isHost: true, canEdit: true };
const cohost = { isHost: false, canEdit: true };
const guest = { isHost: false, canEdit: false };

test("a public or link-only event shares its link", () => {
  for (const visibility of ["public", "link_only", null]) {
    const d = eventShareDecision({ visibility, isHidden: false, publishAt: null }, guest, now);
    assert.equal(d.kind, "link");
    assert.equal(d.menuLabel, "Share event");
    assert.equal(d.menuHint, null);
    assert.equal(d.notice, null);
  }
});

test("a go-public time already passed counts as public", () => {
  const d = eventShareDecision({ visibility: "link_only", publishAt: "2026-10-03T12:00:00Z" }, host, now);
  assert.equal(d.kind, "link");
});

test("a hidden event explains why instead of offering a dead link", () => {
  const forHost = eventShareDecision({ visibility: "link_only", isHidden: true }, host, now);
  assert.equal(forHost.kind, "hidden");
  assert.equal(forHost.menuHint, "Link off while hidden");
  assert.equal(forHost.notice?.title, "Event is hidden");
  assert.match(forHost.notice!.message, /Turn it off in Edit event/);

  const forGuest = eventShareDecision({ visibility: "public", is_hidden: true }, guest, now);
  assert.equal(forGuest.kind, "hidden");
  assert.doesNotMatch(forGuest.notice!.message, /Edit event/);
  assert.match(forGuest.notice!.message, /ticket or invite/);
});

test("hidden wins over a future go-public time", () => {
  const d = eventShareDecision(
    { visibility: "public", isHidden: true, publishAt: "2026-10-05T03:00:00Z", eventTz: LA },
    host,
    now,
  );
  assert.equal(d.kind, "hidden");
});

test("a scheduled event names the go-public time in the event's zone", () => {
  const event = { visibility: "public", is_hidden: false, publish_at: "2026-10-05T03:00:00Z", event_tz: LA };
  const forCohost = eventShareDecision(event, cohost, now);
  assert.equal(forCohost.kind, "not-public-yet");
  assert.equal(forCohost.menuHint, "Link works once public");
  assert.equal(forCohost.notice?.title, "Not public yet");
  assert.equal(
    forCohost.notice?.message,
    "New guests can open the link once the event goes public Sun, Oct 4 at 8:00 PM PDT. To share it now, clear Go public at in Edit event.",
  );

  const forGuest = eventShareDecision(event, guest, now);
  assert.equal(
    forGuest.notice?.message,
    "Until the event goes public Sun, Oct 4 at 8:00 PM PDT, its link only opens for people who already have a ticket or invite.",
  );
});

test("an unparseable go-public time is treated as not public", () => {
  const d = eventShareDecision({ visibility: "public", publishAt: "not a date" }, host, now);
  assert.equal(d.kind, "not-public-yet");
  assert.match(d.notice!.message, /once the event goes public\. To share/);
});

test("a private event goes through invites, even when hidden", () => {
  const forHost = eventShareDecision({ visibility: "private", isHidden: true }, host, now);
  assert.equal(forHost.kind, "invite");
  assert.equal(forHost.menuLabel, "Invite guests");
  assert.equal(forHost.notice, null);

  const forCohost = eventShareDecision({ visibility: "private" }, cohost, now);
  assert.equal(forCohost.kind, "invite-host-only");
  assert.equal(forCohost.notice?.message, "Only the host can invite guests to this event.");
});
