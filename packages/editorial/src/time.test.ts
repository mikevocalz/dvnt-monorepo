import test from "node:test";
import assert from "node:assert/strict";
import { cosmicHoroscopeSlots, editorialDateForInstant, utcToZonedParts, zonedTimeConversion, zonedTimeToUtc } from "./time.ts";

test("normal winter and summer conversions use the correct New York offset", () => {
  const winter = zonedTimeToUtc({ year: 2026, month: 1, day: 15, hour: 7, minute: 0 });
  assert.equal(winter.toISOString(), "2026-01-15T12:00:00.000Z");
  const summer = zonedTimeToUtc({ year: 2026, month: 7, day: 15, hour: 7, minute: 0 });
  assert.equal(summer.toISOString(), "2026-07-15T11:00:00.000Z");
});

test("spring forward nonexistent time moves forward compatibly", () => {
  const conversion = zonedTimeConversion({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 });
  assert.equal(conversion.resolution, "shifted_forward");
  const local = utcToZonedParts(conversion.utc);
  assert.deepEqual({ hour: local.hour, minute: local.minute }, { hour: 3, minute: 0 });
  assert.throws(() => zonedTimeConversion({ year: 2026, month: 3, day: 8, hour: 2, minute: 30 }, "America/New_York", "reject"), /Nonexistent/);
});

test("fall back ambiguous time can select earlier or later instant", () => {
  const wall = { year: 2026, month: 11, day: 1, hour: 1, minute: 30 };
  const earlier = zonedTimeConversion(wall, "America/New_York", "earlier");
  const later = zonedTimeConversion(wall, "America/New_York", "later");
  assert.equal(earlier.utc.toISOString(), "2026-11-01T05:30:00.000Z");
  assert.equal(later.utc.toISOString(), "2026-11-01T06:30:00.000Z");
  assert.equal(earlier.resolution, "earlier");
  assert.equal(later.resolution, "later");
});

test("editorial date is computed in America/New_York rather than UTC", () => {
  assert.equal(editorialDateForInstant(new Date("2026-11-30T04:30:00.000Z")), "2026-11-29");
  assert.equal(editorialDateForInstant(new Date("2026-11-30T05:30:00.000Z")), "2026-11-30");
});

test("cosmic schedule creates twelve local slots forty-five minutes apart", () => {
  const slots = cosmicHoroscopeSlots("acct_dvntcosmic", "2026-11-29");
  assert.equal(slots.length, 12);
  assert.equal(slots[0]?.localTime, "05:00");
  assert.equal(slots[11]?.localTime, "13:15");
  for (let index = 1; index < slots.length; index += 1) {
    assert.equal((slots[index]!.publishAt.getTime() - slots[index - 1]!.publishAt.getTime()) / 60_000, 45);
  }
});
