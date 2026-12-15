"use client";
import { takeRecoveryCapability } from "@dvnt/observability/recovery-privacy";
import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useSearchParams } from "solito/navigation";
import { loadStripe } from "@stripe/stripe-js";
import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import {
  useCheckoutReplacementStore,
  useReplacementPaymentStatus,
} from "@dvnt/app/lib/stores/checkout-replacement-store";
import {
  createReplacementController,
  replacementMoney,
  type ReplacementPayment,
} from "@dvnt/app/lib/api/checkout-replacement";

const BUTTON =
  "rounded-xl bg-cyan-400 px-4 py-3 font-semibold text-black disabled:opacity-50";
const INPUT =
  "my-2 block w-full rounded-lg border border-white/20 bg-black p-3 text-white";
const PAYMENT_START =
  "Payment isn't complete. Confirm below to pay for this replacement.";

function PaymentForm({
  result,
  isCurrent,
}: {
  result: ReplacementPayment;
  isCurrent: () => boolean;
}) {
  const stripe = useStripe();
  const elements = useElements();
  const busy = useRef(false);
  const orderId = result.order_id;
  const { message, locked } = useReplacementPaymentStatus(
    orderId,
    PAYMENT_START,
  );
  const setMessage = (text: string) =>
    useCheckoutReplacementStore.getState().setPaymentMessage(orderId, text);
  const setLocked = (value: boolean) =>
    useCheckoutReplacementStore.getState().setPaymentLocked(orderId, value);

  async function pay() {
    if (!stripe || !elements || busy.current || !isCurrent()) return;
    busy.current = true;
    setLocked(true);
    try {
      const submission = await elements.submit();
      if (!isCurrent()) return;
      if (submission.error) {
        setMessage("Check your payment details, then try again.");
        busy.current = false;
        setLocked(false);
        return;
      }
      const response = await stripe.confirmPayment({
        elements,
        redirect: "if_required",
        confirmParams: {
          return_url:
            window.location.origin +
            "/checkout/replacement-return?orderId=" +
            encodeURIComponent(result.order_id),
        },
      });
      if (!isCurrent()) return;
      setMessage(
        response.error
          ? "We couldn't confirm this payment yet. Check your order or contact support. Don't start another purchase."
          : "Confirming payment and fulfillment. Check My Tickets for your order.",
      );
    } catch {
      if (isCurrent()) {
        setMessage(
          "We don't know if this payment went through. Check your order or contact support. Don't start another purchase.",
        );
      }
    }
  }

  return (
    <div>
      <PaymentElement />
      <p role="status">{message}</p>
      <button
        className={BUTTON}
        disabled={!stripe || locked}
        onClick={() => void pay()}
      >
        Confirm payment
      </button>
    </div>
  );
}

function Payment({
  result,
  isCurrent,
}: {
  result: ReplacementPayment;
  isCurrent: () => boolean;
}) {
  const key =
    result.payment.kind === "payment_sheet"
      ? result.payment.publishable_key
      : null;
  const stripe = useMemo(() => (key ? loadStripe(key) : null), [key]);
  if (result.payment.kind === "pending") {
    return (
      <p>
        Your existing replacement is being checked. Don't pay again. Check My
        Tickets or your original email.
      </p>
    );
  }
  if (result.payment.kind === "hosted") {
    return (
      <div>
        <p>
          Continue to Stripe to review the final total and confirm payment. Your
          order isn't paid yet.
        </p>
        <button
          className={BUTTON}
          onClick={() => {
            if (isCurrent() && result.payment.kind === "hosted") {
              window.location.assign(result.payment.url);
            }
          }}
        >
          Continue to secure payment
        </button>
      </div>
    );
  }
  return (
    <Elements
      stripe={stripe}
      options={{ clientSecret: result.payment.client_secret }}
    >
      <PaymentForm result={result} isCurrent={isCurrent} />
    </Elements>
  );
}

export function CheckoutReplacementScreen({
  recovery = false,
}: {
  recovery?: boolean;
}) {
  const params = useSearchParams();
  const orderId = params?.get("order_id") || "";
  const actor = useAuthStore((s) => s.user?.id || "");
  const enabled =
    process.env.NEXT_PUBLIC_CHECKOUT_REPLACEMENT_ENABLED === "true";
  // Capture and remove the fragment even when the feature is unavailable.
  // Exchange is explicit: merely opening an email link never consumes it.
  const token = useRef<string | null>(null);
  const captured = useRef(false);
  const hasToken = useCheckoutReplacementStore((s) => s.hasRecoveryToken);
  const email = useCheckoutReplacementStore((s) => s.guestEmail);
  const requestOrder = useCheckoutReplacementStore(
    (s) => s.guestOrderReference,
  );
  const { setHasRecoveryToken, setGuestEmail, setGuestOrderReference } =
    useCheckoutReplacementStore.getState();
  const identityKey = actor + "|" + orderId + "|" + String(recovery);
  const live = useRef({ key: identityKey, mounted: true, epoch: 0 });
  if (live.current.key !== identityKey) {
    live.current.key = identityKey;
    live.current.epoch++;
  }
  const generation = live.current.epoch;
  const current = () =>
    live.current.mounted &&
    live.current.epoch === generation &&
    live.current.key === identityKey &&
    (!recovery || !actor);
  const controller = useMemo(
    () =>
      createReplacementController({
        identity: recovery ? { kind: "guest" } : { kind: "member", actor },
        orderId,
        isCurrent: current,
      }),
    [identityKey, generation],
  );
  const state = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot,
  );
  useEffect(() => {
    live.current.mounted = true;
    return () => {
      live.current.mounted = false;
      token.current = null;
      useCheckoutReplacementStore.getState().reset();
    };
  }, []);
  useEffect(() => {
    if (!recovery || captured.current) return;
    captured.current = true;
    const candidate = takeRecoveryCapability();
    if (!actor && candidate && /^[a-f0-9]{64}$/.test(candidate)) {
      token.current = candidate;
      setHasRecoveryToken(true);
    }
  }, [recovery, actor]);
  useEffect(() => {
    if (actor) {
      token.current = null;
      setHasRecoveryToken(false);
    }
  }, [actor]);

  if (!enabled) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h1>Checkout replacement unavailable</h1>
        <p>
          Check your existing order or contact support. Don't start another
          purchase while its outcome is unknown.
        </p>
      </main>
    );
  }
  if (recovery && actor) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h1>Use the original guest session</h1>
        <p>
          Open the recovery link in a signed-out browser. A member account can't
          replace a guest order.
        </p>
      </main>
    );
  }
  if (!recovery && !actor) {
    return (
      <main className="mx-auto max-w-xl space-y-4 p-6">
        <h1>Sign in as the original buyer</h1>
        <p>For a guest order, use the recovery link in your order email.</p>
        <a href="/checkout/recovery">Recover a guest checkout</a>
      </main>
    );
  }
  const busy = ["recovering", "reviewing", "accepting"].includes(state.phase);
  const quote = state.quote;
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <h1>Review replacement checkout</h1>
      <p>
        Your original order stays unchanged. A replacement opens only after we
        confirm its payment was canceled.
      </p>
      {state.message && <p role="status">{state.message}</p>}
      {recovery && !state.recovered && (
        <section>
          {hasToken ? (
            <button
              className={BUTTON}
              disabled={busy}
              onClick={() => {
                const t = token.current;
                token.current = null;
                setHasRecoveryToken(false);
                if (t) void controller.exchange(t);
              }}
            >
              Recover this guest order
            </button>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void controller.request(requestOrder, email);
              }}
            >
              <label>
                Original order reference
                <input
                  className={INPUT}
                  value={requestOrder}
                  onChange={(e) => setGuestOrderReference(e.target.value)}
                  autoComplete="off"
                />
              </label>
              <label>
                Email used for this order
                <input
                  className={INPUT}
                  type="email"
                  value={email}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  autoComplete="email"
                />
              </label>
              <button className={BUTTON} disabled={busy}>
                Send recovery link
              </button>
            </form>
          )}
        </section>
      )}
      {(!recovery || state.recovered) &&
        ["idle", "quoted"].includes(state.phase) &&
        !quote?.resume_only && (
          <button
            className={BUTTON}
            disabled={busy}
            onClick={() => void controller.review()}
          >
            Review current price and availability
          </button>
        )}
      {quote && (
        <section>
          <h2>
            {quote.resume_only
              ? "Existing replacement total: "
              : "Replacement total: "}
            {replacementMoney(quote.total_cents, quote.currency)}
          </h2>
          {!quote.resume_only &&
            quote.total_cents !== quote.previous_total_cents && (
              <p role="alert">
                The total changed from{" "}
                {replacementMoney(quote.previous_total_cents, quote.currency)}.
                Review the new amount before you accept.
              </p>
            )}
          {quote.lines?.map((line, i) => (
            <p key={i}>
              {line.name} × {line.quantity}:{" "}
              {replacementMoney(line.unit_price_cents, quote.currency)} each
            </p>
          ))}
          {quote.tax_mode === "at_checkout" && (
            <p>
              This is the base total. Tax is calculated at Stripe checkout,
              where you review and confirm the final amount before you pay.
            </p>
          )}
          <p>
            Unpaid replacements may be canceled after 60 minutes. A timeout does
            not mean payment failed. Check this order before you try again.
          </p>
          {quote.resume_only ? (
            <p>
              You already accepted this quote. Continue only this replacement.
              No new checkout will be created.
            </p>
          ) : (
            <p>Quote expires {new Date(quote.expires_at).toLocaleString()}.</p>
          )}
          {state.phase === "quoted" && (
            <button className={BUTTON} onClick={() => void controller.accept()}>
              {quote.resume_only
                ? "Continue existing replacement"
                : `Accept ${replacementMoney(quote.total_cents, quote.currency)}${
                    quote.tax_mode === "at_checkout" ? " before tax" : ""
                  } and continue`}
            </button>
          )}
        </section>
      )}
      {state.phase === "unknown" && (
        <button className={BUTTON} onClick={() => void controller.accept()}>
          Resume this same request
        </button>
      )}
      {busy && (
        <p role="status">
          {state.phase === "accepting"
            ? "Saving your accepted quote…"
            : "Checking…"}
        </p>
      )}
      {state.phase === "payment" && state.payment && (
        <Payment
          key={state.payment.order_id}
          result={state.payment}
          isCurrent={current}
        />
      )}
      <a href="/feed/events/my-tickets">Check My Tickets</a>
    </main>
  );
}

export default CheckoutReplacementScreen;
