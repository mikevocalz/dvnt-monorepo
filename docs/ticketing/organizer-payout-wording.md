# Organizer guide: payout wording

Use the same wording as the [web screens](../../packages/app/lib/payments/organizer-payout-copy.ts):

> Payouts are reviewed after the event and can be held. Stripe handles bank deposits separately.

From your event’s management screen, open **Finance → Payout History** to see recorded payouts and net amounts. The Finance overview separates the balance in Stripe, funds still processing, DVNT release, and bank arrival. **Verify destination** opens your Stripe account and verification settings. **Disputes** lists cases with the response deadline first; use **View order** where DVNT has a matched order. Submit reason-specific evidence through Stripe. If DVNT cannot verify an amount or deadline, it shows that it is unavailable. A **Recorded** date is when DVNT created the payout record; it does not confirm a release or bank deposit. Check the connected Stripe account for the bank payout status. If nothing is listed, DVNT has no payout to show there; do not infer a promised or missed deposit date from an empty screen. For fees, direct organizers to their event reports rather than quoting a rate in help or screenshot captions.

For screenshots, use a demo or redacted account. Show the payout status without displaying personal, banking or real event financial information.

## Internal policy check before publication

The legacy five-business-day helper is not evidence of a universal live payout deadline. The [two-business-day policy preview](../runbooks/payouts-release.md#future-policy-two-business-days) is explicitly offline, not production scheduling. Neither figure belongs in a universal guide or a bank-arrival promise. Verify release eligibility and bank delivery separately before documenting any dated commitment. This copy does not change fee calculations, payout policy, schedules, holds, or payments.
