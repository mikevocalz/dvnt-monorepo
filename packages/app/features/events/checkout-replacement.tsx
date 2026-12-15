import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { View, Text, Pressable, Linking, ScrollView } from "react-native";
import { useLocalSearchParams } from "expo-router";
import { initStripe, useStripe } from "@stripe/stripe-react-native";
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

const PAYMENT_START =
  "Payment isn't complete. Continue to review and confirm it.";

function Payment({
  result,
  isCurrent,
}: {
  result: ReplacementPayment;
  isCurrent: () => boolean;
}) {
  const { initPaymentSheet, presentPaymentSheet } = useStripe();
  const flight = useRef(false);
  const orderId = result.order_id;
  const { message, locked } = useReplacementPaymentStatus(
    orderId,
    PAYMENT_START,
  );
  const setMessage = (text: string) =>
    useCheckoutReplacementStore.getState().setPaymentMessage(orderId, text);
  const setLocked = (value: boolean) =>
    useCheckoutReplacementStore.getState().setPaymentLocked(orderId, value);
  const release = () => {
    flight.current = false;
    setLocked(false);
  };

  async function pay() {
    if (flight.current || !isCurrent()) return;
    flight.current = true;
    setLocked(true);
    try {
      if (result.payment.kind === "pending") return;
      if (result.payment.kind === "hosted") {
        await Linking.openURL(result.payment.url);
        if (isCurrent()) {
          setMessage(
            "When you finish at Stripe, check your order here. Opening checkout doesn't confirm payment.",
          );
        }
        return;
      }
      await initStripe({ publishableKey: result.payment.publishable_key });
      if (!isCurrent()) return;
      const init = await initPaymentSheet({
        merchantDisplayName: "DVNT",
        paymentIntentClientSecret: result.payment.client_secret,
        allowsDelayedPaymentMethods: true,
        returnURL: "dvnt://checkout/replacement-return",
      });
      if (!isCurrent()) return;
      if (init.error) {
        setMessage(
          "The payment form didn't load. Try this same payment again later. Don't start another purchase.",
        );
        release();
        return;
      }
      const sheet = await presentPaymentSheet();
      if (!isCurrent()) return;
      if (sheet.error?.code === "Canceled") {
        setMessage(
          "You closed the payment form. You can reopen this same payment.",
        );
        release();
        return;
      }
      setMessage(
        sheet.error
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

  if (result.payment.kind === "pending") {
    return (
      <Text className="text-foreground">
        Your existing replacement is being checked. Don't pay again. Check My
        Tickets or your original email.
      </Text>
    );
  }
  return (
    <View className="gap-4 p-4">
      <Text className="text-foreground" accessibilityLiveRegion="polite">
        {message}
      </Text>
      <Pressable
        className="rounded-xl bg-card p-4"
        accessibilityRole="button"
        accessibilityState={{ disabled: locked }}
        disabled={locked}
        onPress={() => void pay()}
      >
        <Text className="text-foreground">Continue to secure payment</Text>
      </Pressable>
    </View>
  );
}

export default function CheckoutReplacementScreen() {
  const params = useLocalSearchParams<{ order_id?: string }>();
  const orderId = typeof params.order_id === "string" ? params.order_id : "";
  const actor = useAuthStore((s) => s.user?.id || "");
  const enabled =
    process.env.EXPO_PUBLIC_CHECKOUT_REPLACEMENT_ENABLED === "true";
  const key = actor + "|" + orderId;
  const live = useRef({ key, mounted: true, epoch: 0 });
  if (live.current.key !== key) {
    live.current.key = key;
    live.current.epoch++;
  }
  const generation = live.current.epoch;
  const isCurrent = () =>
    live.current.mounted &&
    live.current.epoch === generation &&
    live.current.key === key;
  const controller = useMemo(
    () =>
      createReplacementController({
        identity: { kind: "member", actor },
        orderId,
        isCurrent: () => isCurrent() && !!actor,
      }),
    [key, generation],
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
      useCheckoutReplacementStore.getState().reset();
    };
  }, []);

  if (!enabled) {
    return (
      <View className="gap-4 p-4">
        <Text className="text-foreground" accessibilityRole="header">
          Checkout replacement unavailable
        </Text>
        <Text className="text-foreground">
          Check your existing order or contact support. Don't start another
          purchase while its outcome is unknown.
        </Text>
      </View>
    );
  }
  if (!actor) {
    return (
      <View className="gap-4 p-4">
        <Text className="text-foreground" accessibilityRole="header">
          Sign in as the original buyer
        </Text>
        <Text className="text-foreground">
          For a guest order, open the recovery link in a signed-out browser.
        </Text>
        <Pressable
          className="rounded-xl bg-card p-4"
          accessibilityRole="link"
          onPress={() =>
            void Linking.openURL("https://dvntapp.live/checkout/recovery")
          }
        >
          <Text className="text-foreground">Recover a guest checkout</Text>
        </Pressable>
      </View>
    );
  }
  const quote = state.quote;
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Text
        className="text-foreground text-xl font-bold"
        accessibilityRole="header"
      >
        Review replacement checkout
      </Text>
      <Text className="text-foreground">
        Your original order stays unchanged. A replacement opens only after we
        confirm its payment was canceled.
      </Text>
      {state.message && (
        <Text
          className="text-foreground text-xl font-bold"
          accessibilityRole="alert"
        >
          {state.message}
        </Text>
      )}
      {["idle", "quoted"].includes(state.phase) && !quote?.resume_only && (
        <Pressable
          className="rounded-xl bg-card p-4"
          accessibilityRole="button"
          onPress={() => void controller.review()}
        >
          <Text className="text-foreground">
            Review current price and availability
          </Text>
        </Pressable>
      )}
      {quote && (
        <View className="gap-4 p-4">
          <Text className="text-foreground">
            {quote.resume_only
              ? "Existing replacement total: "
              : "Replacement total: "}
            {replacementMoney(quote.total_cents, quote.currency)}
          </Text>
          {!quote.resume_only &&
            quote.total_cents !== quote.previous_total_cents && (
              <Text className="text-foreground" accessibilityRole="alert">
                The total changed from{" "}
                {replacementMoney(quote.previous_total_cents, quote.currency)}.
                Review the new amount before you accept.
              </Text>
            )}
          {quote.lines?.map((line, i) => (
            <Text className="text-foreground" key={i}>
              {line.name} × {line.quantity}:{" "}
              {replacementMoney(line.unit_price_cents, quote.currency)} each
            </Text>
          ))}
          {quote.tax_mode === "at_checkout" && (
            <Text className="text-foreground">
              This is the base total. Tax is calculated at Stripe checkout,
              where you review and confirm the final amount before you pay.
            </Text>
          )}
          <Text className="text-foreground">
            Unpaid replacements may be canceled after 60 minutes. A timeout does
            not mean payment failed. Check this order before you try again.
          </Text>
          {quote.resume_only ? (
            <Text className="text-foreground">
              You already accepted this quote. Continue only this replacement.
              No new checkout will be created.
            </Text>
          ) : (
            <Text className="text-foreground">
              Quote expires {new Date(quote.expires_at).toLocaleString()}.
            </Text>
          )}
          {state.phase === "quoted" && (
            <Pressable
              className="rounded-xl bg-card p-4"
              accessibilityRole="button"
              onPress={() => void controller.accept()}
            >
              <Text className="text-foreground">
                {quote.resume_only
                  ? "Continue existing replacement"
                  : `Accept ${replacementMoney(quote.total_cents, quote.currency)}${
                      quote.tax_mode === "at_checkout" ? " before tax" : ""
                    } and continue`}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      {state.phase === "unknown" && (
        <Pressable
          className="rounded-xl bg-card p-4"
          accessibilityRole="button"
          onPress={() => void controller.accept()}
        >
          <Text className="text-foreground">Resume this same request</Text>
        </Pressable>
      )}
      {["reviewing", "accepting"].includes(state.phase) && (
        <Text className="text-foreground">Checking…</Text>
      )}
      {state.phase === "payment" && state.payment && (
        <Payment
          key={state.payment.order_id}
          result={state.payment}
          isCurrent={isCurrent}
        />
      )}
    </ScrollView>
  );
}
