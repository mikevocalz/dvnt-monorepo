# Event-only guest checkout with a verified age requirement

AFTER PLAY is public and 21+, with Spicy content. Its guest purchase option should not change its listing, expose gated content, or mint a community account. Existing unrestricted public guest checkout stays the same.

The policy module is tested but is not wired into production routes. Do not enable a browser-only override. The release candidate must provide:

1. An organizer-scoped event opt-in and a purchase-only landing with a safe event label, not the private/Spicy event view.
2. A short-lived anonymous checkout in a first-party session. Offer clear consent before sending the guest to a provider configured to verify the event's minimum age. Accept the verifier's authenticated decision for that session only. Persist a threshold verdict, event and expiry, not a copy of ID images or a raw birthday. No external return query may stand in for that decision.
3. The status/quote/hold/payment APIs all enforce the same opted-in event and checkout policy. Require the already-reviewed inventory, price and issuance guards for admission plus Extended PLAY. Preserve the standalone Bottle Fee schedule. Existing sessions retain their terms; never change product configuration while an old order is unresolved.
4. Prove in the sandbox: guest above the age floor buys admission and the optional extension without a DVNT account; Stripe confirms the expected total; one email carries the right credentials, with one successful admission across two scanners. Reopening does not create a duplicate order. The unpublished/hidden/private/wrong-event/underage/pending flows must remain closed.
5. Verify the provider workflow and exact checkout relay in test mode before promoting; keep any provider credentials outside the repo. Do not deploy this draft or change event flags from the review branch.
