import test from "node:test";
import assert from "node:assert/strict";
import { buildIcs, icsFileName } from "./ics.ts";

const stamp = new Date("2026-12-01T12:00:00.000Z");
const file = (event: Parameters<typeof buildIcs>[0]): string => {
  const ics = buildIcs(event, stamp);
  assert.ok(ics !== null, "expected a calendar file");
  return ics;
};

test("one event with UTC times, a three-hour default length and CRLF lines", () => {
  const ics = file({ uid: "event-42@dvnt", title: "Basement Set", startsAt: "2026-12-05T01:00:00.000Z", location: "Sneaky Lynk", url: "https://dvnt.app/e/42" });
  assert.equal(ics, [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//DVNT//Event//EN", "BEGIN:VEVENT",
    "UID:event-42@dvnt", "DTSTAMP:20261201T120000Z", "DTSTART:20261205T010000Z", "DTEND:20261205T040000Z",
    "SUMMARY:Basement Set", "LOCATION:Sneaky Lynk", "URL:https://dvnt.app/e/42", "END:VEVENT", "END:VCALENDAR",
  ].join("\r\n"));
});

test("an end after the start is kept; one before it falls back to three hours", () => {
  const at = (endsAt: string) => file({ uid: "u", title: "T", startsAt: "2026-12-05T01:00:00Z", endsAt }).match(/DTEND:(\w+)/)?.[1];
  assert.equal(at("2026-12-05T02:30:00Z"), "20261205T023000Z");
  assert.equal(at("2026-12-05T00:30:00Z"), "20261205T040000Z");
});

test("text is escaped so a title cannot add lines or properties", () => {
  const ics = file({ uid: "u", title: "Late; night, set\nBEGIN:VALARM", startsAt: "2026-12-05T01:00:00Z", description: "a\\b" });
  assert.ok(ics.includes("\r\nSUMMARY:Late\\; night\\, set\\nBEGIN:VALARM\r\n"));
  assert.match(ics, /\r\nDESCRIPTION:a\\\\b\r\n/);
  assert.equal(ics.split("\r\n").filter((l) => l.startsWith("BEGIN:")).length, 2);
});

test("no start time, no file", () => {
  assert.equal(buildIcs({ uid: "u", title: "T", startsAt: "not a date" }, stamp), null);
  assert.equal(buildIcs({ uid: "u", title: "T", startsAt: null }, stamp), null);
});

test("file names keep letters and digits only", () => {
  assert.equal(icsFileName("Basement Set: Vol/2"), "Basement-Set-Vol-2.ics");
  assert.equal(icsFileName("   "), "event.ics");
});
