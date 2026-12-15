/**
 * node --test packages/app/lib/payments/organizer-disputes.test.ts
 *
 * The organizer dispute queue must never read an outage as "no disputes",
 * must put the earliest response deadline first, and must not show amounts
 * or deadlines for cases Stripe hasn't confirmed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Dispute } from "../types/payments.ts";
import {
  actionSummary,
  disputeEvidenceChecklist,
  disputeListState,
  disputeReasonLabel,
  disputeStatusView,
  formatDisputeAmount,
  formatResponseDeadline,
  mergeDisputePages,
  needsResponse,
  sortDisputeQueue,
} from "./organizer-disputes.ts";

function dispute(over: Partial<Dispute>): Dispute {
  return {
    id: "du_x", orderId: "ord_x", providerVerified: true, status: "under_review",
    amountCents: 4250, currency: "usd", reason: "general", createdAt: "2026-12-01T00:00:00Z",
    actionRequired: false, ...over,
  };
}

test("an outage or a missing coverage flag never reads as a verified empty queue", () => {
  assert.deepEqual(disputeListState({ result: null, failed: true }), { kind: "error" });
  assert.deepEqual(disputeListState({ result: null, failed: false }), { kind: "loading" });
  assert.deepEqual(disputeListState({ result: { data: [], hasMore: false }, failed: false }), { kind: "empty", verified: false, incomplete: true, hasMore: false });
  assert.deepEqual(disputeListState({ result: { data: [], hasMore: false, coverageIncomplete: true }, failed: false }), { kind: "empty", verified: false, incomplete: true, hasMore: false });
  assert.deepEqual(disputeListState({ result: { data: [], hasMore: false, coverageIncomplete: false }, failed: false }), { kind: "empty", verified: true, incomplete: false, hasMore: false });
  assert.deepEqual(
    disputeListState({ result: { data: [], hasMore: true, cursor: "c1", coverageIncomplete: false }, failed: false }),
    { kind: "empty", verified: false, incomplete: false, hasMore: true },
    "an empty page with more to load is not a verified empty queue",
  );
});

test("cases needing a response come first, earliest deadline first, then newest", () => {
  const sorted = sortDisputeQueue([
    dispute({ id: "closed-new", status: "won", createdAt: "2026-12-10T00:00:00Z" }),
    dispute({ id: "late", status: "needs_response", actionRequired: true, evidenceDueBy: "2026-12-30T00:00:00Z" }),
    dispute({ id: "no-deadline", status: "needs_response", actionRequired: true }),
    dispute({ id: "soon", status: "warning_needs_response", actionRequired: true, evidenceDueBy: "2026-12-16T00:00:00Z" }),
    dispute({ id: "closed-old", status: "lost", createdAt: "2026-11-01T00:00:00Z" }),
    dispute({ id: "unverified", providerVerified: false, actionRequired: true, createdAt: "2026-12-05T00:00:00Z" }),
  ]);
  assert.deepEqual(sorted.map(d => d.id), ["soon", "late", "no-deadline", "closed-new", "unverified", "closed-old"]);
  const state = disputeListState({ result: { data: sorted, hasMore: false, coverageIncomplete: false }, failed: false });
  assert.equal(state.kind, "list");
  if (state.kind === "list") {
    assert.equal(state.actionCount, 3);
    assert.equal(state.incomplete, false);
  }
  assert.equal(actionSummary(3), "3 cases need a response. Earliest deadline first.");
  assert.equal(actionSummary(1), "1 case needs a response. Earliest deadline first.");
});

test("pages merge without duplicates and keep a failure sticky", () => {
  const first = { data: [dispute({ id: "a" }), dispute({ id: "b" })], hasMore: true, cursor: "c1", coverageIncomplete: true };
  const merged = mergeDisputePages(first, { data: [dispute({ id: "b", status: "won" }), dispute({ id: "c" })], hasMore: false, coverageIncomplete: false });
  assert.deepEqual(merged.data.map(d => d.id), ["a", "b", "c"]);
  assert.equal(merged.data[1].status, "won", "the later copy of a case wins");
  assert.equal(merged.hasMore, false);
  assert.equal(merged.cursor, undefined);
  assert.equal(merged.coverageIncomplete, true, "an earlier failed page keeps the list unconfirmed");
  const ok = mergeDisputePages({ ...first, coverageIncomplete: false }, { data: [], hasMore: true, cursor: "c2", coverageIncomplete: false });
  assert.equal(ok.coverageIncomplete, false);
  assert.equal(ok.cursor, "c2");
});

test("the server's \"unverified\" status is never shown as a Stripe state", () => {
  const d = dispute({ providerVerified: true, status: "unverified", actionRequired: true, amountCents: null, currency: null, reason: null });
  assert.equal(disputeStatusView(d).label, "Status unavailable");
  assert.equal(formatDisputeAmount(d, "en-US"), "Amount unavailable");
  assert.equal(needsResponse(d), false);
  assert.match(disputeReasonLabel(d), /hasn't confirmed/);
  assert.ok(disputeEvidenceChecklist({ ...d, reason: null }).length > 0);
});

test("an unverified case hides amount, status and response prompt", () => {
  const d = dispute({ providerVerified: false, status: "needs_response", actionRequired: true, amountCents: 999999 });
  assert.equal(formatDisputeAmount(d, "en-US"), "Amount unavailable");
  assert.equal(disputeStatusView(d).label, "Status unavailable");
  assert.equal(needsResponse(d), false);
  assert.match(disputeReasonLabel(d), /hasn't confirmed/);
});

test("amounts use the dispute currency's minor unit", () => {
  assert.equal(formatDisputeAmount(dispute({ amountCents: 4250 }), "en-US"), "$42.50");
  assert.equal(formatDisputeAmount(dispute({ amountCents: 5000, currency: "jpy" }), "en-US"), "¥5,000");
  assert.equal(formatDisputeAmount(dispute({ amountCents: Number.NaN }), "en-US"), "Amount unavailable");
});

test("deadlines carry a time zone", () => {
  assert.equal(formatResponseDeadline("2026-12-20T23:59:59Z", "en-US", "America/New_York"), "Dec 20, 2026, 6:59 PM EST");
  assert.equal(formatResponseDeadline("2026-12-20T23:59:59Z", "en-US", "UTC"), "Dec 20, 2026, 11:59 PM UTC");
  assert.equal(formatResponseDeadline("not a date"), null);
  assert.equal(formatResponseDeadline(undefined), null);
});

test("status labels distinguish inquiries, appeals and final outcomes", () => {
  assert.equal(disputeStatusView(dispute({ status: "warning_needs_response" })).label, "Inquiry: needs response");
  assert.equal(disputeStatusView(dispute({ status: "appeal_under_review" })).label, "Appeal under review");
  assert.equal(disputeStatusView(dispute({ status: "prevented" })).tone, "positive");
  assert.equal(disputeStatusView(dispute({ status: "something_new" as Dispute["status"] })).label, "Check Stripe for status");
});

test("evidence checklist follows the dispute reason", () => {
  assert.ok(disputeEvidenceChecklist(dispute({ reason: "product_not_received" })).some(l => /check-in/.test(l)));
  assert.ok(disputeEvidenceChecklist(dispute({ reason: "duplicate" })).some(l => /refund record/.test(l)));
  assert.ok(disputeEvidenceChecklist(dispute({ reason: "unknown_reason" })).length > 0);
  assert.match(disputeReasonLabel(dispute({ reason: "fraudulent" })), /didn't make this purchase/);
  assert.match(disputeReasonLabel(dispute({ reason: "insufficient_funds" })), /bank reported/);
});
