# DVNT Finance: design and verification brief

Audience: event business owners checking money between event operations, on phone or desktop. The workspace should tell them the next action without requiring live accounting help. Visual authority is DVNT's existing dark web tools (navy surfaces, cyan action, clear status). No hero art, chart, promotional copy, or decorative motion.

| Direction tested against the workflow | Decision |
| --- | --- |
| Balance-first dashboard | Rejected: four equal cards gave amounts priority over next action. |
| Separate tabs for Payout, Destination, and Disputes | Rejected: hides the answer on mobile and duplicates already routable screens. |
| Finance ledger at the event entry point, with a deadline-first inbox | Chosen: one raised list separates funds, schedule and bank delivery. Details remain in existing routes. |

Keep the current Payout History, Transactions, Bank & Verification and branding actions. Web and the app use the same overview rows and dispute rules (`lib/payments/organizer-finance.ts`, `lib/payments/organizer-disputes.ts`). Present account verification, data not available, and dispute-list coverage separately from actual empty balances or lists. Finance is shown in an event's management tools only for its owner; the destination page protects its own data through the signed-in account. No hosted dashboard action, case submission or payout is automatic.

## Screenshot guide capture checklist

Use a synthetic organizer business and fictional ticket records. Capture 390px and 1440px: event management > Finance, Finance > Bank & verification, Finance > Payout History, Finance > Disputes, and a case with its deadline and View order. Include a screenshot with unverified balance or incomplete dispute data in support docs. Do not show account numbers or real attendee evidence. Do not label a DVNT record as a bank deposit or show the proposed three-day policy as live.
