# Runbook — legacy payouts-release: do not re-run

**Money-moving legacy aggregate endpoint, not a payout-recovery tool.** Do not
invoke it manually, populate historical release dates, enable a cron job, widen
status constraints, or clear a hold to get commissions out. It can send an
organizer transfer as well as promoter transfers. Historical destination charges
already allocated proceeds to organizers; rerunning aggregate settlement can pay
an organizer twice. Organizer allocations are not platform-available funds.

## Verified incident, November 19, 2026

- The five commission-bearing events have no `payout_release_at`. The deployed
  endpoint selects only pending events with a non-null, due release date.
- No payout job was present in Supabase `cron.job`. External scheduling has NOT
  been ruled out; a comment saying “hourly” is not evidence of a working schedule.
- `settlement_claim_legacy_event` writes `processing`, which the deployed event
  constraint rejects. This fails atomically before transfers. Do not relax that
  constraint as a standalone repair.
- The NYC event has an external-payment quarantine. Preserve its exact covered
  obligations and event hold. A completed outside receipt is not a Stripe ID.
- No matching payout heartbeat was recorded. The old watchdog does not alert
  on an absent row, so silence is not proof of healthy execution.

## Why retries are not guaranteed safe

Deterministic Stripe idempotency keys and an overlap lock do not prove exactly-once
settlement. The old key depends on a mutable payout window; ledger writes can fail
after provider success. Organizer math uses remaining unsettled promoter rows, so
retrying after partial success can overstate organizer entitlement. An unknown
provider outcome must remain uncertain until reconciled. Never generate a new
operation/key because time passed or a search returned no result.

## Safe diagnosis (read-only)

Use authorized SELECT-only inspection of event dates/status, exact ledger rows,
quarantines, receipts, account bindings, cron inventory, and actual constraints.
Independently reconcile exhaustive provider history in the correct platform and
connected-account context. Pending ledger entries do not prove nonpayment; bank
payouts do not prove a particular promoter commission was settled.

`scripts/payments/promoter-preflight.mjs` assesses a supplied snapshot offline. It
has no database/provider access and always returns `executionAllowed: false`.
Explicit event/promoter scope, fresh evidence, holds, prior receipts, uncertain
provider outcomes and malformed economics are checked. Unknowns remain blockers.
It is a review aid, not a dry-run of the execution worker. In the integrated worker,
`execute:false` still writes reconciliation state; do not run it on production for
a read-only check. Recipient compatibility tests run with synthetic provider responses.

Run offline tests: `node --test scripts/test-promoter-preflight.mjs`.

## Recovery contract before any separately authorized payment

1. Bind an immutable operation to exact ledger/order IDs, amount, currency,
   beneficiary, provider account/mode and source evidence. Exclude reported or
   settled external obligations and held/disputed/canceled orders.
2. Separate per-promoter claims from organizer settlement. No organizer transfer
   is permitted in historical commission recovery. Verify destination-charge
   funding and any host-side rail; metadata alone cannot move host funds back.
3. Reserve exact rows atomically once. Use a stable operation key independent of
   mutable dates. Provider-success/write-failure and timeout enter durable
   reconciliation states. No fresh transfer until exact provider evidence resolves
   the previous outcome. Preserve receipts and claim history.
4. Prove actual recipient capability/ownership, available funding, permissions,
   schema compatibility, and crash/concurrency recovery using isolated fixtures.
   Review the payout-recovery branches against the current base rather than merging their whole stack
   as an emergency shortcut. No live migration or execution is authorized here.
5. Existing overdue amounts need separate exact payment review and approval, not
   retrospective auto-release. Preserve duplicate-payment controls throughout.

## Future policy: two business days

The requested future promoter policy is **two business days after the event's
local end**, not five. The offline `previewTwoBusinessDays` helper accepts a
reviewed local end date, timezone and holiday calendar with explicit coverage.
It skips weekends and supplied holidays, refuses missing coverage and returns a
local date only. It does not guess a holiday jurisdiction, release time, bank
arrival date or convert UTC into local dates. Those must be reviewed before rollout.
It never backfills old events, activates a schedule or overrides holds, source
reconciliation, receipts, funding or recipient capability. The policy preview is
not implemented production payment scheduling. Actual transfer execution remains
blocked until the recovery contract above is implemented and proved.

Use `evaluateFuturePromoterSchedule` to hand a reviewed per-event schedule
to a future scheduler. It derives the event's local end date from the verified
timestamp and IANA zone, checks an explicit start-of-policy cutoff and holiday
coverage, and returns `due_for_checks` on or after the second local business
day. That label is calendar eligibility only. It cannot authorize transfers
or specify when money arrives at the recipient's bank. Events that started
before the cutoff are excluded, as are nonpending events and events with
unresolved dispute checks.

Production wiring must source a verified event zone and end time, use the
reviewed calendar, and call a separately verified promoter-first worker, not
the legacy aggregate endpoint. Keep claims, hold checks, historical receipt
reconciliation and provider idempotency at the actual payment boundary.

## Promoters before the organizer

This ordering applies to the whole event, not just the organizer's current
order. Two business days is the promoter eligibility window; it does not
override a hold or reserve the organizer's remainder ahead of promoters.
Keep the organizer release blocked while a promoter payment is unresolved,
including missing payout setup, partial funding, an ambiguous transfer, or
an external payment not matched to a verified receipt. An event with a
complete, reconciled ledger and no promoter balance does not get a new
promoter hold. The read-only `assessOrganizerPayoutOrder` checks this contract;
enforce the same ordering with an atomic event-wide check in the actual worker
before allowing an organizer transfer.

## Platform-owner dispute policy (not a payment enablement)

`DVNT_PLATFORM_OWNER_AUTH_ID` is a server-owned edge-function setting containing
one exact, verified canonical `users.auth_id`. It defaults to empty, which keeps
normal whole-event dispute holds. Provisioning or changing it is a separate
reviewed operation; this change contains no live identity or configuration.
Never derive it from a username, display name, admin role, request field, or
user-editable metadata. The policy reads the event host from the database.

For a configured owner-hosted event, `charge.dispute.created` first persists the
order's disputed status, then skips only the new blanket event hold. It does not
clear existing holds or remove the order's dispute/timeline. Identity read
failures retain the normal hold. No money moves through this policy helper.

**This is not yet a working owner payout path.** The release job still refuses
an owner event with disputed orders, reporting
`owner_dispute_requires_order_settlement`. This is a settlement implementation
prerequisite, not the normal owner-wide dispute-risk rule. The current SQL
summary includes ticket/add-on revenue without excluding disputed orders, so
bypassing the release gate would transfer disputed money. It must not happen.
The separate draft order-allocation ledger has no production transfer adapter.
Unrelated promoter allocations can only be released after that adapter safely
isolates their funding and excludes disputed/refunded allocations. This patch
intentionally does not calculate an unsafe prorated event amount.

Before enabling any actual owner settlement, reconcile legacy NULL/destination
charge models, prior transfers and uncertain intents; verify per-order refund
and dispute debits, fees, reserves, available platform funds (including negative
balances), and Stripe account capabilities. Existing durable claim/intent and
prior settlement guards remain intact. Do not requeue an existing generic hold
or configure this exception as a workaround for those checks. Deployment,
configuration, migration, reconciliation and fund movement are outside this PR.

### Promoter scheduling in the integrated draft (not live)

A reviewed event can opt in to promoter eligibility at local midnight on the
second business date after its explicit, reviewed end. Count weekdays, excluding
reviewed observed holidays and other closed dates; the calendar must cover the
full span. The organizer keeps its existing release window and cannot claim
while any promoter obligation for the event remains unresolved. The transfer
worker still requires verified source, funding, fulfillment, recipient capability
and no applicable hold. Eligibility is not a bank deposit guarantee.

An opt-in applies only where the event starts and the original checkout is
created on or after the reviewed effective timestamp. No policies are seeded.
A changed end time, revoked review or incomplete calendar does not open the
promoter window. A later reviewed date can delay a frozen window; an earlier
one cannot accelerate it. An explicit later payout floor remains respected.
A replacement does not opt an older checkout in or remove its frozen floor.

Do not populate legacy `events.payout_release_at` to backfill promoter dates.
Historical reconciliation is separate: dry-run exact unpaid obligations,
exclude verified external payments, and keep held events out. Neither this
draft nor its tests enable production payouts or migrate historical rows.
