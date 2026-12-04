# Admission-only online products

Keep the original product ID, unit price, inventory, per-person cap, sale
window, and ticket/QR. A product marked `with_admission` appears under
**Add to your ticket** on the signed-in web admission checkout. The existing
cart holds and prices both lines; it cannot reserve the product by itself.
The default `standalone` behavior is unchanged, including delayed opening.

## Must pass before activation

1. Use a verified synthetic adult on the isolated DVNT staging backend.
   Verify age normally through the account's stored fixture verdict. Do not
   reuse production customer credentials or disable verification. Test a
   second, verified account without an invitation as a negative control.
2. Copy the venue event's ticket types and date/sale windows into a staging-only
   event. Keep it hidden; invite only the synthetic test buyer. Verify no
   access without an invitation and no visibility or category leak signed out.
3. Use the staged web code, SQL and edge adapters together. Set
   `DVNT_LINKED_ADMISSION_PRODUCTS=true` on staging only. Set just the synthetic
   extension to `with_admission` and leave the separately scheduled fee standalone.
4. Buy one admission and one extension with the Stripe sandbox. Verify the
   exact charge, inventory decrement, both real credentials, one receipt,
   organizer payout destination, and replay safety. Verify normal product,
   mobile web, native checkout, and desk scanner behavior before enabling it
   on an event that uses those entry points.
5. Apply no production data changes or migrations until the coordinated
   release is ready. Recheck the exact organizer, event and product, open
   holds, price and dates immediately before flipping the event setting.
   If there is a payment in flight or audience/sale state differs, stop and
   reconcile it rather than replacing or withdrawing inventory underneath it.

The SQL remains outside automatic migration discovery. These fixtures do not
log into a hosted account, send an email, use a live card, or deploy anything.
