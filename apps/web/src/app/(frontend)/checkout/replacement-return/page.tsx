import Link from "next/link";

/** URL parameters are untrusted navigation hints, never payment evidence. */
export default function Page() {
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1>Confirming your order</h1>
      <p>
        Your payment and order still need to be verified. Returning from checkout doesn't confirm
        payment or ticket issuance.
      </p>
      <p>
        Please do not pay again. Check My Tickets or the email address you used for this order.
        Contact support if it hasn't appeared.
      </p>
      <Link href="/feed/events/my-tickets">Check My Tickets</Link>
    </main>
  );
}
