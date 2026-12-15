import type { PayoutSummary } from "../types/payments";

/**
 * Rows for the organizer Finance overview (web and native). Each row keeps
 * Stripe balance, DVNT's payout record and bank arrival apart: a DVNT release
 * record is not a bank deposit, and an unverified balance is never shown as
 * $0.00.
 */

export interface FinanceRow {
  key: "available" | "processing" | "nextRecord" | "release" | "bank";
  label: string;
  value: string;
  /** False when the value stands in for data DVNT could not confirm. */
  confirmed: boolean;
}

export const FINANCE_UNAVAILABLE = "Not available";

function usd(cents: number | null | undefined, locale?: string): string | null {
  if (typeof cents !== "number" || !Number.isSafeInteger(cents)) return null;
  return new Intl.NumberFormat(locale ?? "en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

export function formatReleaseDate(iso: string | null | undefined, locale?: string, timeZone?: string): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone,
  }).format(new Date(ms));
}

export function financeOverviewRows(
  summary: PayoutSummary | null | undefined,
  options: { locale?: string; timeZone?: string } = {},
): FinanceRow[] {
  const balanceOk = summary?.balanceVerified === true;
  const available = balanceOk ? usd(summary?.availableBalanceCents, options.locale) : null;
  const processing = balanceOk ? usd(summary?.pendingBalanceCents, options.locale) : null;
  // A failed payout-record read means the schedule is unknown, which is
  // different from "nothing scheduled".
  const recordsOk = !!summary && summary.nextPayoutVerified !== false;
  const release = recordsOk ? formatReleaseDate(summary?.nextReleaseAt, options.locale, options.timeZone) : null;
  const nextNet = release ? usd(summary?.nextRecordedNetCents, options.locale) : null;
  const nextValue = !recordsOk ? FINANCE_UNAVAILABLE
    : !release ? "None scheduled"
    : nextNet ?? "Amount not recorded";
  return [
    { key: "available", label: "Available in Stripe", value: available ?? FINANCE_UNAVAILABLE, confirmed: available !== null },
    { key: "processing", label: "Still processing in Stripe", value: processing ?? FINANCE_UNAVAILABLE, confirmed: processing !== null },
    { key: "nextRecord", label: "Next DVNT payout", value: nextValue, confirmed: nextNet !== null },
    { key: "release", label: "DVNT release date", value: release ?? (recordsOk ? "No date set" : FINANCE_UNAVAILABLE), confirmed: release !== null },
    { key: "bank", label: "Bank arrival", value: "Shown in Stripe after release", confirmed: false },
  ];
}

/** True when any overview figure stands in for data DVNT couldn't read. */
export function balanceNeedsRecheck(summary: PayoutSummary | null | undefined): boolean {
  return summary?.balanceVerified !== true || summary.nextPayoutVerified === false;
}
