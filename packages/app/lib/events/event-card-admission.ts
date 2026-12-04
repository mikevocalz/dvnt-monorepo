import { computeFees, formatCents } from "../stripe/fee-calculator";

export type EventCardAdmission = {
  baseCents: number;
  totalCents: number;
};

type AdmissionPriceRow = {
  admission_prices_cents?: unknown;
  fee_mode?: unknown;
  free_rsvp?: boolean;
};

/** Match the checkout fee policy, including the absorb-to-pass fallback. */
export function resolveEventCardAdmission(row?: AdmissionPriceRow): EventCardAdmission | null {
  if (!row) return null;
  const amounts = Array.isArray(row.admission_prices_cents) ? row.admission_prices_cents : [];
  let smallest: EventCardAdmission | null = null;
  for (const cents of amounts) {
    if (!Number.isSafeInteger(cents) || cents < 0) continue;
    const fees = computeFees(cents, 1);
    const totalCents = row.fee_mode === "absorb" && fees.application_fee_amount <= cents
      ? cents : fees.customer_charge_amount;
    if (!smallest || totalCents < smallest.totalCents) smallest = { baseCents: cents, totalCents };
  }
  if (!smallest && row.free_rsvp === true) return { baseCents: 0, totalCents: 0 };
  return smallest;
}

export function formatEventCardAdmission(admission?: EventCardAdmission | null): string | null {
  if (!admission) return null;
  return admission.totalCents === 0 ? "Free" : `From ${formatCents(admission.totalCents)}`;
}
