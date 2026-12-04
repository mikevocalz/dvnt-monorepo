import { computeFees, formatCents } from "../stripe/fee-calculator";

export type EventCardAdmission = {
  baseCents: number;
  totalCents: number;
};

export type AdmissionPriceRow = {
  admission_prices_cents?: unknown;
  fee_mode?: unknown;
  free_rsvp?: boolean;
  tier_prices?: unknown;
};

/** Match the checkout fee policy, including the absorb-to-pass fallback. */
function eventAdmissionTotalCents(cents: number, feeMode: unknown): number {
  const fees = computeFees(cents, 1);
  return feeMode === "absorb" && fees.application_fee_amount <= cents
    ? cents : fees.customer_charge_amount;
}

/** Public tier labels never present an unknown/locked/unavailable amount as Free. */
export function formatPublicAdmissionTier(row: AdmissionPriceRow | null | undefined, tierId: string): string | null {
  const prices = row?.tier_prices;
  if (!prices || typeof prices !== "object" || !Object.prototype.hasOwnProperty.call(prices, tierId)) return null;
  const cents = (prices as Record<string, unknown>)[tierId];
  if (typeof cents !== "number" || !Number.isSafeInteger(cents) || cents < 0) return null;
  const total = eventAdmissionTotalCents(cents, row?.fee_mode);
  return total === 0 ? "Free" : formatCents(total);
}

export function resolveEventCardAdmission(row?: AdmissionPriceRow | null): EventCardAdmission | null {
  if (!row) return null;
  const amounts = Array.isArray(row.admission_prices_cents) ? row.admission_prices_cents : [];
  let smallest: EventCardAdmission | null = null;
  for (const cents of amounts) {
    if (!Number.isSafeInteger(cents) || cents < 0) continue;
    const totalCents = eventAdmissionTotalCents(cents, row.fee_mode);
    if (!smallest || totalCents < smallest.totalCents) smallest = { baseCents: cents, totalCents };
  }
  if (!smallest && row.free_rsvp === true) return { baseCents: 0, totalCents: 0 };
  return smallest;
}

export function formatEventCardAdmission(admission?: EventCardAdmission | null): string | null {
  if (!admission) return null;
  return admission.totalCents === 0 ? "Free" : `From ${formatCents(admission.totalCents)}`;
}
