/**
 * node --test packages/app/lib/payments/organizer-finance.test.ts
 *
 * The Finance overview must not show $0.00 for a balance it couldn't read,
 * and must keep DVNT's release record apart from bank arrival.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { PayoutSummary } from "../types/payments.ts";
import { FINANCE_UNAVAILABLE, balanceNeedsRecheck, financeOverviewRows } from "./organizer-finance.ts";

const base: PayoutSummary = {
  availableBalanceCents: 2500, pendingBalanceCents: 700, balanceVerified: true,
  nextReleaseAt: "2026-12-18T17:00:00Z", nextRecordedNetCents: 12345,
  currency: "usd", payoutsEnabled: true, totalPayoutsCents: 9000, totalEventsPaidOut: 1,
};
const values = (s: PayoutSummary | null) =>
  Object.fromEntries(financeOverviewRows(s, { locale: "en-US", timeZone: "America/New_York" }).map(r => [r.key, r.value]));

test("verified balances and a dated payout record are shown with the release time zone", () => {
  assert.deepEqual(values(base), {
    available: "$25.00",
    processing: "$7.00",
    nextRecord: "$123.45",
    release: "Dec 18, 2026, 12:00 PM EST",
    bank: "Shown in Stripe after release",
  });
  assert.equal(balanceNeedsRecheck(base), false);
});

test("an unverified or missing summary never shows $0.00", () => {
  for (const summary of [{ ...base, balanceVerified: false, availableBalanceCents: 0, pendingBalanceCents: 0 }, { ...base, balanceVerified: undefined }, null]) {
    const v = values(summary as PayoutSummary | null);
    assert.equal(v.available, FINANCE_UNAVAILABLE);
    assert.equal(v.processing, FINANCE_UNAVAILABLE);
    assert.equal(balanceNeedsRecheck(summary as PayoutSummary | null), true);
  }
});

test("without a release date there is no payout amount or bank promise", () => {
  const v = values({ ...base, nextReleaseAt: null });
  assert.equal(v.release, "No date set");
  assert.equal(v.nextRecord, "None scheduled");
  assert.ok(!Object.values(v).some(x => /business day|arrive by|deposited/i.test(x)));
});

test("a failed payout-record read is unavailable, not \"none scheduled\"", () => {
  const v = values({ ...base, nextPayoutVerified: false, nextReleaseAt: null, nextRecordedNetCents: null });
  assert.equal(v.nextRecord, FINANCE_UNAVAILABLE);
  assert.equal(v.release, FINANCE_UNAVAILABLE);
  assert.equal(balanceNeedsRecheck({ ...base, nextPayoutVerified: false }), true);
});

test("a dated payout without a recorded amount says so", () => {
  const v = values({ ...base, nextRecordedNetCents: null });
  assert.equal(v.nextRecord, "Amount not recorded");
  assert.match(v.release, /Dec 18, 2026/);
});
