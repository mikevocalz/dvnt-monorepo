/**
 * node --test packages/app/lib/stripe/fee-parity.test.ts
 *
 * Organizer screens quote the platform fee from feeRateLabel(). This pins the
 * client calculator, and so that label, to the server calculator checkout
 * charges with (apps/mobile/supabase/functions/_shared/fee-calculator.ts).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import * as server from "../../../../apps/mobile/supabase/functions/_shared/fee-calculator.ts";
import { FEE_PERCENT_BPS, FEE_PER_TICKET_CENTS, FEE_POLICY_VERSION, computeFees, feeRateLabel } from "./fee-calculator.ts";
import { ORGANIZER_FEE_AGREEMENT, ORGANIZER_TICKET_FEES_HINT } from "../payments/organizer-payout-copy.ts";

test("client and server calculators share one rate", () => {
  assert.equal(FEE_POLICY_VERSION, server.FEE_POLICY_VERSION);
  assert.equal(FEE_PERCENT_BPS, server.FEE_PERCENT_BPS);
  assert.equal(FEE_PER_TICKET_CENTS, server.FEE_PER_TICKET_CENTS);
});

test("client and server calculators charge identical fees", () => {
  for (const qty of [1, 2, 7]) {
    // The server refuses prices under its minimum, so start there (and at free).
    for (const subtotal of [0, ...Array.from({ length: 1600 }, (_, i) => qty * server.MIN_TIER_PRICE_CENTS + i * 37)]) {
      const c = computeFees(subtotal, qty), s = server.computeFees(subtotal, qty);
      assert.deepEqual(
        [c.buyer_fee, c.organizer_fee, c.application_fee_amount, c.customer_charge_amount, c.organizer_transfer_amount],
        [s.buyer_fee, s.organizer_fee, s.application_fee_amount, s.customer_charge_amount, s.organizer_transfer_amount],
        `subtotal ${subtotal}, qty ${qty}`,
      );
    }
  }
});

test("the quoted rate is what the server takes from the organizer", () => {
  // One $100 ticket: the label's percent of 10000 plus the label's per-ticket cents.
  const s = server.computeFees(10000, 1);
  assert.equal(s.organizer_fee, (10000 * server.FEE_PERCENT_BPS) / 10000 + server.FEE_PER_TICKET_CENTS);
  assert.equal(s.buyer_fee, s.organizer_fee);
  assert.equal(feeRateLabel(), "2.5% + $1.00 per ticket");
});

test("organizer copy quotes the calculator's label, not a literal", () => {
  assert.ok(ORGANIZER_TICKET_FEES_HINT.includes(feeRateLabel()));
  assert.ok(ORGANIZER_FEE_AGREEMENT.includes(feeRateLabel()));
  assert.doesNotMatch(ORGANIZER_TICKET_FEES_HINT, /5% \+ \$1\/ticket|business days/);
});
