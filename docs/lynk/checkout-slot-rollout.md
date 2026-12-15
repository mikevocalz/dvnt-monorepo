# Sneaky Lynk checkout guard

One private checkout slot per host keeps separate tabs from issuing separate
payable links. Matching requests reuse the same provider key or existing
Checkout Session. A different plan waits. Provider session identity is bound to
the recorded host, customer, plan and slot. Recording the provider result and
one pending order is atomic.

## Before rollout

- Verify that the displayed plans match the exact Stripe and app-store product
  amounts approved by the owner. This fix does not change any price or limit.
- Review/apply the slot migration before deploying the new Edge function.
  Stop legacy workers from accepting new checkouts during the handoff; their
  requests did not acquire checkout slots. Verify the Orders contract against
  the production schema before any release.
- A slot without a recorded provider response permits same-key replay for one
  hour. After that, leave it blocked until an operator reconciles the exact
  provider session and order. Never clear solely because time elapsed. Once a
  recorded Checkout Session is complete, only a matching, provider-confirmed
  terminal subscription can permit another enrollment.
- Do not restore old checkout behavior while any payable links or uncertain
  provider effects exist. No migration or live provider action was taken here.

## Verification

The Node Edge fixtures exercise concurrent same-plan and different-plan tabs,
lost provider responses, existing legacy links, webhook lag, expiry and a
missing slot migration. Both concurrency controls fail against the old code.

For database proof on a disposable local PostgreSQL cluster, point
`LYNK_CHECKOUT_TEST_SOCKET` to its socket and run
`node scripts/test-lynk-checkout-slot-postgres.cjs`. It creates and drops its
own database. It checks racing claims and result writes, service-only access,
stale bindings, and rollback of both the order and reservation update.

Provider references: [request idempotency](https://docs.stripe.com/api/idempotent_requests),
[Checkout Session listing](https://docs.stripe.com/api/checkout/sessions/list),
[subscription listing](https://docs.stripe.com/api/subscriptions/list).
Provider-side acceptance remains an authorized staging task.

## Follow-up acceptance and rollout order

Apply the combined-seat-cap, no-show claim and approved-catalog migrations
after the earlier event/inventory/notice and checkout-slot migrations and
before deploying their callers together. Capacity rejects active capacity
plus held admissions that the tier's recorded sales do not account for. It
never trims an old event's tiers, cancels an order or revokes issued tickets.

The existing 15-minute no-show policy remains enabled. The timer is checked by
the scheduled sweep; a service-only transition takes the same event row lock
as host Start, so only the winner can cancel or start, not both. Successful
claims still use existing Stripe refund keys and an existing owner cancellation
does not need this claim.

Approved catalog: Free 5, Tier 1 $15/month and 25, Tier 2 $25/month and 50.
Only active catalog rows are updated. A paid plan requires an existing Stripe
Price that matches the exact amount, currency, monthly interval, and configured
product; the Edge function does not create a Price or Product on demand. A
missing Tier 2 pin remains unavailable until an approved price is configured
and verified. Neither the migration nor the checkout changes existing
subscriber or catalog Stripe IDs as part of rollout preparation.

Proof: `node scripts/test-lynk-event-release-safety-postgres.cjs` with the
local disposable socket above loads the exact inventory, Start, no-show and
catalog migrations and verifies both orders of the Start/cancel race. The
checkout-slot proof remains separate and both run without a provider.
