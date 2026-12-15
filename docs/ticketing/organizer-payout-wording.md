# Organizer guide: payout and dispute wording

Organizer screens on web and in the app take their wording from
[organizer-payout-copy.ts](../../packages/app/lib/payments/organizer-payout-copy.ts),
[organizer-finance.ts](../../packages/app/lib/payments/organizer-finance.ts) and
[organizer-disputes.ts](../../packages/app/lib/payments/organizer-disputes.ts).
Help articles and screenshot captions should use the same words.

> Payouts are reviewed after the event and can be held, for example while a dispute is open. Stripe handles bank deposits separately.

## Finance

Open an event's management screen and choose **Finance** (event owners only). The payout overview has five rows:

| Row | Source | What it means |
| --- | --- | --- |
| Available in Stripe | Stripe balance on the connected account | Funds Stripe reports as available. |
| Still processing in Stripe | Stripe balance on the connected account | Funds Stripe has not made available yet. |
| Next DVNT payout | DVNT `payouts` record | Net amount of the earliest pending payout that has a release date. |
| DVNT release date | DVNT `payouts` record | When DVNT plans to release that payout, with time zone. Not a bank date. |
| Bank arrival | Stripe | Always "Shown in Stripe after release". DVNT does not promise a deposit date. |

When DVNT cannot read the Stripe balance, the first two rows say **Not available**; when it cannot read its own payout records, the two DVNT rows do. Either way a **Check again** button appears, and nothing shows $0.00 or "None scheduled" for data DVNT couldn't read. A dated payout with no recorded amount shows **Amount not recorded**. If the Stripe account status itself can't be read, the screen shows an error with **Try again**; it does not show the account as disconnected.

**Payout History** lists DVNT payout records. The **Recorded** date is when DVNT created the record; it does not confirm a release or a bank deposit. **Bank & verification** opens the Stripe account and verification settings. The fee figure on organizer screens comes from `feeRateLabel()` in [fee-calculator.ts](../../packages/app/lib/stripe/fee-calculator.ts), built from the same constants checkout charges with (policy `v1_250_1pt`: 2.5% + $1.00 per paid ticket on each side). `fee-parity.test.ts` fails if that file and the server calculator disagree. Help text should quote the same figure and send organizers to their event reports for exact amounts.

## Disputes

The dispute queue puts cases that need a response first, earliest deadline first, and shows each deadline with its time zone. It loads 25 disputed orders and 20 connected-account disputes at a time; **Load more** fetches the next page, and the sort covers loaded cases only. Opening a case shows the buyer's stated reason in plain language and a short list of evidence to gather for that reason. Evidence is submitted in the organizer's Stripe dashboard; DVNT does not submit, accept or close disputes. **View order** appears only when DVNT matched the case to an order.

Three states are kept apart:

- **No disputes**: every source answered and there are no cases.
- **No cases loaded** / "This list may be missing cases": a Stripe or DVNT source didn't answer, or there were more cases than one page. The organizer should check Stripe.
- **Couldn't load disputes**: the request failed. The organizer should try again before assuming no response is due.

A disputed order DVNT can't match in Stripe comes back with status `unverified` and no amount, currency or reason, and shows **Amount unavailable** and **Status unavailable**, with no deadline. Ticket checkout uses destination charges, so DVNT looks these cases up on the platform Stripe account, where Stripe creates them; the connected account is listed too, for any direct charge.

## Screenshots

Use a demo or redacted account. Show payout and dispute status without personal, banking or real event financial information.

## Internal policy check before publication

The legacy five-business-day helper is not evidence of a universal live payout deadline. The [two-business-day policy preview](../runbooks/payouts-release.md#future-policy-two-business-days) is explicitly offline, not production scheduling. Neither figure belongs in a universal guide or a bank-arrival promise, and the three-day schedule tested in #330 is not live. Verify release eligibility and bank delivery separately before documenting any dated commitment. This wording does not change fee calculations, payout policy, schedules, holds, or payments.
