import test from "node:test";
import assert from "node:assert/strict";
import { eventWaitingCopy } from "./event-waiting-copy.ts";
import { useEventLynkWaitStore } from "../stores/event-lynk-wait-store.ts";

const STATUSES = ["checking", "waiting", "reconnecting", "ready", "stopped"] as const;
const text = (copy: ReturnType<typeof eventWaitingCopy>) => Object.values(copy).join("\n");

test("an event that is not a ticketed Sneaky Lynk event keeps the no-promise lobby copy, word for word", () => {
  for (const options of [{}, { ticketIsSeat: false }]) {
    const copy = eventWaitingCopy("waiting", options);
    assert.deepEqual(copy, {
      eyebrow: "EVENT LYNK · LOBBY",
      title: "You're early. Settle in.",
      status: "Connected to the lobby · Waiting for the host",
      body: "When the host starts, we'll try to join with your reviewed choices. Entry still depends on access and available space.",
      privacy: "Your camera and microphone stay off while you wait.",
      capacity: "This lobby isn't a queue or a reserved seat.",
    });
    assert.equal(eventWaitingCopy("ready", options).status, "Checking room access and available space…");
    for (const status of STATUSES) assert.doesNotMatch(text(eventWaitingCopy(status, options)), /refund|your seat/i);
  }
});

test("a ticketed Sneaky Lynk event tells the holder the ticket is a seat and never denies it", () => {
  for (const status of STATUSES) {
    const copy = eventWaitingCopy(status, { ticketIsSeat: true });
    assert.match(copy.body, /^Your ticket is your seat\./);
    assert.doesNotMatch(text(copy), /isn't a|reserved seat|available space|we'll try/i);
    assert.doesNotMatch(text(copy), /!/);
    assert.equal(copy.privacy, "Your camera and microphone stay off while you wait.");
  }
});

test("the host no-show refund is stated once, in every waiting state", () => {
  for (const status of STATUSES) {
    const all = text(eventWaitingCopy(status, { ticketIsSeat: true }));
    assert.equal(all.match(/refunded automatically/g)?.length, 1, status);
    assert.match(all, /If the host doesn't start within 15 minutes of the start time, the event is cancelled and your ticket is refunded automatically\./);
  }
});

test("a caller that passes only the status gets the current wait's answer, and nothing after the wait ends", () => {
  const store = useEventLynkWaitStore.getState();
  assert.match(eventWaitingCopy("waiting").capacity, /isn't a queue/);
  store.setEvent("room-a", { ticketIsSeat: true, startsAt: "2026-12-05T01:00:00Z" });
  assert.match(eventWaitingCopy("waiting").capacity, /refunded automatically/);
  assert.equal(useEventLynkWaitStore.getState().startsAt, "2026-12-05T01:00:00Z");
  store.clear("room-b");
  assert.match(eventWaitingCopy("waiting").capacity, /refunded automatically/, "another room's exit does not clear this wait");
  store.clear("room-a");
  assert.match(eventWaitingCopy("waiting").capacity, /isn't a queue/);
  assert.equal(useEventLynkWaitStore.getState().roomId, null);
});
