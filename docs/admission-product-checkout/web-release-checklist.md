# DVNT ticketing cutover (web only)

Ship guest birthday, the AFTER PLAY guest purchase entry, Google and signup fixes,
signed-in Apple Pay, and the approved Extended PLAY sale mode as one change.
Do not publish just one component or disable the event's age rule.

## Verify before switching traffic

- Stage the exact web tree once without assigning either live domain. At phone
  width check the sign-in handoff, U.S. dates in signup and guest checkout,
  scoped 21+ guest eligibility, an invalid or underage submission, and the
  organizer and buyer entry points. Outside AFTER PLAY, Spicy retains its
  existing sign-in policy. Never send a birthday to Stripe.
- Confirm that the signed-in checkout creates a destination charge as the
  platform. Embedded Apple Pay is governed by the platform's live payment
  method domain entries. Prepare both dvntapp.live and www.dvntapp.live. Leave
  the hosted guest checkout's existing wallet configuration alone.
- Confirm stock and both types of holds for the exact Extended PLAY tier;
  reconcile any older payable attempt before changing sale mode. Do not cancel
  existing customer attempts as part of activating this product. Prove the
  sandbox order, credentials and receipt for the actual release pricing. No
  live order or test charge.
- Preserve the prior web deployment, exact Edge sources and the existing
  product configuration for rollback. The sale-mode migration and service
  changes remain inactive until the preflight is clear.

## Cutover

- Use the single verified build and its matching services, not plain master.
- Register the two domains in the approved Stripe account as part of
  cutover. Read back enabled and Apple Pay active on each. Stripe renders the
  wallet when the buyer's browser and device are eligible; preserve card
  checkout as the fallback. No merchant or payout settings need to change.
- Verify both public domains. Verify AFTER PLAY shows the guest ticket entry
  and that a quote stays read-only. Test member checkout on a wallet-capable
  browser without confirming a payment. Never place a live verification order.
- If a release gate fails, stop the cutover or restore the prior deployment
  and configuration. Disable only registrations created in this rollout if
  rollback requires it. Do not alter payments, age access, Bottle Fee, or
  unrelated events.
