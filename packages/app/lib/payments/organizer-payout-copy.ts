// Organizer-facing copy only. A recorded payout is not a bank deposit date.
import { feeRateLabel } from "../stripe/fee-calculator.ts";
export const ORGANIZER_PAYOUT_GUIDANCE =
  "Payouts are reviewed after the event and can be held, for example while a dispute is open. Stripe handles bank deposits separately.";

export const ORGANIZER_PAYOUT_HISTORY_HINT =
  "Recorded payouts are listed under Finance > Payout History.";

/** The fee figure comes from the calculator checkout uses (policy v1_250_1pt). */
export const ORGANIZER_TICKET_FEES_HINT =
  `DVNT's platform fee is ${feeRateLabel()} on paid tickets, taken from your payout. Your event reports show the exact amounts.`;

/** Paid-ticket agreement line: buyer fee and organizer fee, same source. */
export const ORGANIZER_FEE_AGREEMENT =
  `Buyers pay a service fee of ${feeRateLabel()}, and DVNT takes ${feeRateLabel()} from your payout. If you absorb the buyer fee, both come from your payout.`;
