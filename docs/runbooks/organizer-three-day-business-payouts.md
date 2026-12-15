# DVNT organizer payouts: three-business-day rollout

## Approved direction, not active yet

For eligible ticket proceeds, target release on the third business day after the event ends in its verified local time zone, with no additional DVNT waiting period. Route only the reconciled organizer net to the Stripe account bound to that event's organizer business. Stripe sends bank payouts separately. Do not promise that a deposit will land in a bank account in three days.

Do not introduce a blanket DVNT hold. This does not release previously held or disputed funds, waive Stripe verification, substitute a personal or platform account, bypass existing promoter-first accounting, or retry an uncertain payment. Historical events must not be automatically enrolled. Existing checkout allocation to the correct business is not a second payment; track the Stripe payout instead.

## Before enabling

- Confirm the source charge model and already-allocated funds for the exact event. Do not repurpose the legacy aggregate payout endpoint; [the runbook](payouts-release.md) documents duplicate-payment risk and why a three-day calendar alone is not sufficient.
- Verify the event-to-business binding and matching connected Stripe account, recipient capability and bank payout readiness. Check verified timezone, holiday calendar coverage and future-only cutover.
- In an isolated Stripe sandbox, verify connected-account credit and bank-payout reporting separately; test funding delays, disputes, a blocked or wrong account, historical events, pending promoters, and crash or retry after provider success. Reuse the proven durable claim and idempotency boundary.
- Enable only after verifying the scheduler and recovery path on the final target and obtaining approval for exact production scope. Start with a reviewed future cohort. Do not rewrite old release dates or change the connected account's global payout schedule to emulate a per-event deadline.

Use the per-order preview only for a complete, verified set of orders with matched provider dispute IDs and confirmed allocation evidence. One disputed order is excluded; independently reconciled clean orders remain eligible on day three. Stop for unknown scope, existing event-wide holds, or unresolved transfer outcomes. This does not clear an existing event-wide hold or change the separate promoter payout calendar.

The offline preview does not call Stripe, return a bank arrival date, enable scheduling, or authorize a transfer. DVNT's public [copy update](https://github.com/mikevocalz/dvnt-monorepo/pull/329) remains date-neutral until real release and destination are verified end to end. See [Stripe payout timing](https://docs.stripe.com/payouts).

**Copy after activation:** “DVNT releases eligible event proceeds to your connected business Stripe account three business days after the event ends, with no additional DVNT waiting period. Stripe and your bank determine when the deposit arrives.”
