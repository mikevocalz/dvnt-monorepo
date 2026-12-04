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
