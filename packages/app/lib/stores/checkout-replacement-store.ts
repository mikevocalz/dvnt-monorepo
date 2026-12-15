import { create } from "zustand";

/**
 * UI state for one checkout-replacement flow (web and native). In memory only:
 * the guest recovery inputs and token flag must never outlive the screen, so
 * there is no persistence and the screen calls `reset` when it unmounts.
 */
interface PaymentStatus {
  orderId: string;
  message: string | null;
  locked: boolean;
}

interface CheckoutReplacementState {
  payment: PaymentStatus | null;
  hasRecoveryToken: boolean;
  guestEmail: string;
  guestOrderReference: string;
  setPaymentMessage: (orderId: string, message: string) => void;
  setPaymentLocked: (orderId: string, locked: boolean) => void;
  setHasRecoveryToken: (hasRecoveryToken: boolean) => void;
  setGuestEmail: (guestEmail: string) => void;
  setGuestOrderReference: (guestOrderReference: string) => void;
  reset: () => void;
}

const initial = {
  payment: null,
  hasRecoveryToken: false,
  guestEmail: "",
  guestOrderReference: "",
};

/** Status for a different successor order never leaks into this one. */
function paymentFor(
  state: CheckoutReplacementState,
  orderId: string,
): PaymentStatus {
  return state.payment?.orderId === orderId
    ? state.payment
    : { orderId, message: null, locked: false };
}

export const useCheckoutReplacementStore = create<CheckoutReplacementState>(
  (set) => ({
    ...initial,
    setPaymentMessage: (orderId, message) =>
      set((s) => ({ payment: { ...paymentFor(s, orderId), message } })),
    setPaymentLocked: (orderId, locked) =>
      set((s) => ({ payment: { ...paymentFor(s, orderId), locked } })),
    setHasRecoveryToken: (hasRecoveryToken) => set({ hasRecoveryToken }),
    setGuestEmail: (guestEmail) => set({ guestEmail }),
    setGuestOrderReference: (guestOrderReference) =>
      set({ guestOrderReference }),
    reset: () => set(initial),
  }),
);

/** Message and lock for the payment step of `orderId`, falling back to `initialMessage`. */
export function useReplacementPaymentStatus(
  orderId: string,
  initialMessage: string,
) {
  const payment = useCheckoutReplacementStore((s) => s.payment);
  const current = payment?.orderId === orderId ? payment : null;
  return {
    message: current?.message ?? initialMessage,
    locked: current?.locked ?? false,
  };
}
