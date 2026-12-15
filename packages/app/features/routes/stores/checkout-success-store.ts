import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Wait timer on the checkout success screen (`(protected)/checkout/success`). */
export interface CheckoutSuccessState {
  elapsedMs: number;
  setElapsedMs: Setter<number>;
}

export const checkoutSuccessStore = createScopedStore<CheckoutSuccessState>(
  (set) => ({
    elapsedMs: 0,
    setElapsedMs: fieldSetter(set, "elapsedMs"),
  }),
  "checkoutSuccessStore",
);
