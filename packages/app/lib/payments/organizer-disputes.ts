import type { Dispute, PaginatedResponse } from "../types/payments";

/**
 * Presentation rules for the organizer dispute queue, shared by the web and
 * native screens. Status and reason values follow the Stripe Dispute object
 * (https://docs.stripe.com/api/disputes/object). A case DVNT could not match
 * to Stripe (`providerVerified !== true`) never shows an amount, status or
 * deadline, because the local order row is not the source of truth.
 */

export type DisputeTone = "action" | "info" | "positive" | "negative" | "neutral";

export interface DisputeStatusView {
  label: string;
  tone: DisputeTone;
}

const STATUS_VIEWS: Record<string, DisputeStatusView> = {
  needs_response: { label: "Needs response", tone: "action" },
  warning_needs_response: { label: "Inquiry: needs response", tone: "action" },
  appeal_needs_response: { label: "Appeal: needs response", tone: "action" },
  under_review: { label: "Under review", tone: "info" },
  warning_under_review: { label: "Inquiry under review", tone: "info" },
  appeal_under_review: { label: "Appeal under review", tone: "info" },
  won: { label: "Won", tone: "positive" },
  prevented: { label: "Prevented", tone: "positive" },
  lost: { label: "Lost", tone: "negative" },
  charge_refunded: { label: "Refunded", tone: "neutral" },
  warning_closed: { label: "Inquiry closed", tone: "neutral" },
};

export const UNVERIFIED_STATUS: DisputeStatusView = { label: "Status unavailable", tone: "neutral" };

/** Stripe confirmed this case. Unmatched cases carry status "unverified". */
export function isVerifiedDispute(dispute: Dispute): boolean {
  return dispute.providerVerified === true && dispute.status !== "unverified";
}

export function disputeStatusView(dispute: Dispute): DisputeStatusView {
  if (!isVerifiedDispute(dispute)) return UNVERIFIED_STATUS;
  return STATUS_VIEWS[dispute.status] ?? { label: "Check Stripe for status", tone: "neutral" };
}

/** Badge colours on the dark (#06070d) surface; every pair is at least 4.5:1. */
export const DISPUTE_TONE_COLORS: Record<DisputeTone, { bg: string; text: string }> = {
  action: { bg: "rgba(239, 68, 68, 0.15)", text: "#F87171" },
  info: { bg: "rgba(59, 130, 246, 0.15)", text: "#60A5FA" },
  positive: { bg: "rgba(34, 197, 94, 0.15)", text: "#4ADE80" },
  negative: { bg: "rgba(239, 68, 68, 0.15)", text: "#FCA5A5" },
  neutral: { bg: "rgba(156, 163, 175, 0.15)", text: "#D1D5DB" },
};

export function needsResponse(dispute: Dispute): boolean {
  return isVerifiedDispute(dispute) && dispute.actionRequired === true;
}

const REASON_LABELS: Record<string, string> = {
  fraudulent: "The cardholder says they didn't make this purchase.",
  product_not_received: "The buyer says they didn't get their ticket or couldn't attend.",
  product_unacceptable: "The buyer says the event wasn't as described.",
  duplicate: "The buyer says they were charged twice.",
  credit_not_processed: "The buyer says a promised refund never arrived.",
  subscription_canceled: "The buyer says they canceled before being charged.",
  unrecognized: "The buyer doesn't recognize the charge.",
  customer_initiated: "The buyer opened the dispute with their bank.",
  noncompliant: "The card network says the payment broke its rules.",
};

const BANK_REASONS = new Set([
  "bank_cannot_process",
  "check_returned",
  "debit_not_authorized",
  "incorrect_account_details",
  "insufficient_funds",
]);

export function disputeReasonLabel(dispute: Dispute): string {
  if (!isVerifiedDispute(dispute)) return "Stripe hasn't confirmed this case yet.";
  if (!dispute.reason) return "The bank didn't give a specific reason.";
  if (BANK_REASONS.has(dispute.reason)) return "The buyer's bank reported a problem with the payment.";
  return REASON_LABELS[dispute.reason] ?? "The bank didn't give a specific reason.";
}

const EVIDENCE: Record<string, string[]> = {
  fraudulent: [
    "Order receipt with the buyer's name and email",
    "Ticket scan or check-in record",
    "Messages with the buyer about the event",
  ],
  product_not_received: [
    "Ticket delivery email or ticket record",
    "Ticket scan or check-in record",
    "Event date, venue and any change notices",
  ],
  product_unacceptable: [
    "The event listing as it read when the ticket was bought",
    "Refund policy shown at checkout",
    "Messages with the buyer",
  ],
  duplicate: [
    "Receipts showing each charge bought different tickets",
    "Or the refund record for the second charge",
  ],
  credit_not_processed: [
    "Refund policy shown at checkout",
    "The refund record, or why the refund was declined",
    "Messages with the buyer",
  ],
};
EVIDENCE.subscription_canceled = EVIDENCE.credit_not_processed;

const DEFAULT_EVIDENCE = [
  "Order receipt",
  "Ticket delivery and check-in record",
  "Refund policy and any messages with the buyer",
];

/** What to gather for this reason. Submission happens in Stripe, not DVNT. */
export function disputeEvidenceChecklist(dispute: Dispute): string[] {
  return (dispute.reason && EVIDENCE[dispute.reason]) || DEFAULT_EVIDENCE;
}

function time(value: string | undefined | null, fallback: number): number {
  const parsed = value ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Cases needing a response first, earliest deadline first; then newest. */
export function sortDisputeQueue(disputes: readonly Dispute[]): Dispute[] {
  return [...disputes].sort((a, b) => {
    const aAct = needsResponse(a), bAct = needsResponse(b);
    if (aAct !== bAct) return aAct ? -1 : 1;
    if (aAct) {
      const aDue = time(a.evidenceDueBy, Infinity), bDue = time(b.evidenceDueBy, Infinity);
      if (aDue !== bDue) return aDue < bDue ? -1 : 1;
    }
    return time(b.createdAt, 0) - time(a.createdAt, 0);
  });
}

export function formatDisputeAmount(dispute: Dispute, locale?: string): string {
  const { amountCents, currency } = dispute;
  if (!isVerifiedDispute(dispute) || typeof amountCents !== "number" || !Number.isSafeInteger(amountCents)
    || !currency || !/^[a-z]{3}$/i.test(currency)) {
    return "Amount unavailable";
  }
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: currency.toUpperCase() });
  const digits = money.resolvedOptions().maximumFractionDigits ?? 2;
  return money.format(amountCents / 10 ** digits);
}

/** Deadline with its time zone, e.g. "Dec 20, 2026, 6:59 PM EST". */
export function formatResponseDeadline(iso: string | undefined | null, locale?: string, timeZone?: string): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", year: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short", timeZone,
  }).format(new Date(ms));
}

export function formatDisputeDate(iso: string | undefined | null, locale?: string, timeZone?: string): string | null {
  const ms = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(ms)) return null;
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", year: "numeric", timeZone }).format(new Date(ms));
}

export type DisputeListState =
  | { kind: "loading" }
  | { kind: "error" }
  | { kind: "empty"; verified: boolean; incomplete: boolean; hasMore: boolean }
  | { kind: "list"; incomplete: boolean; hasMore: boolean; actionCount: number; disputes: Dispute[] };

/**
 * A list is only "verified" when every loaded page said coverage was
 * complete and there are no more pages. A missing flag (older function
 * deploys) counts as incomplete, so an outage never reads as "no disputes".
 * `incomplete` means a source failed; `hasMore` means pages are left to load.
 */
export function disputeListState(input: {
  result: PaginatedResponse<Dispute> | null;
  failed: boolean;
}): DisputeListState {
  if (input.failed) return { kind: "error" };
  if (!input.result) return { kind: "loading" };
  const incomplete = input.result.coverageIncomplete !== false;
  const hasMore = input.result.hasMore === true && !!input.result.cursor;
  const disputes = sortDisputeQueue(input.result.data ?? []);
  if (disputes.length === 0) return { kind: "empty", verified: !incomplete && !hasMore, incomplete, hasMore };
  return { kind: "list", incomplete, hasMore, actionCount: disputes.filter(needsResponse).length, disputes };
}

/**
 * Merges a later page into what's loaded. Cases are de-duplicated by id
 * (the newest copy wins) and coverage stays incomplete once any page was.
 */
export function mergeDisputePages(
  loaded: PaginatedResponse<Dispute>,
  page: PaginatedResponse<Dispute>,
): PaginatedResponse<Dispute> {
  const byId = new Map(loaded.data.map((d) => [d.id, d] as const));
  for (const d of page.data ?? []) byId.set(d.id, d);
  return {
    data: [...byId.values()],
    hasMore: page.hasMore === true,
    cursor: page.hasMore ? page.cursor : undefined,
    coverageIncomplete: loaded.coverageIncomplete !== false || page.coverageIncomplete !== false,
  };
}

export const DISPUTE_COPY = {
  loadFailed: "Couldn't load disputes. Try again before assuming no response is due.",
  incomplete: "This list may be missing cases. Check your Stripe dashboard for other disputes and deadlines.",
  emptyVerifiedTitle: "No disputes",
  emptyVerifiedBody: "When a buyer disputes a charge, it shows up here with its response deadline.",
  emptyUnverifiedTitle: "No cases loaded",
  emptyUnverifiedBody: "DVNT couldn't confirm the full list, so this doesn't mean you have no disputes. Check Stripe.",
  loadMore: "Load more",
  loadingMore: "Loading…",
  loadMoreFailed: "Couldn't load more cases. Try again.",
  moreToLoad: "More cases to load. The order above covers loaded cases only.",
  noDeadline: "Check Stripe for the deadline",
  submitInStripe: "Submit evidence in your Stripe dashboard. DVNT doesn't submit it for you.",
  unverifiedDetail: "DVNT found a disputed order but couldn't match it in Stripe. Check Stripe for the amount, status and deadline.",
} as const;

export function actionSummary(actionCount: number): string {
  if (actionCount === 0) return "No case needs a response right now.";
  return `${actionCount} ${actionCount === 1 ? "case needs" : "cases need"} a response. Earliest deadline first.`;
}
