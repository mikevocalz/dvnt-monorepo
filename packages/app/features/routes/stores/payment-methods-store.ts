import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

/** Add-card flag on the payment methods settings screen (`settings/payment-methods`). */
export interface PaymentMethodsState {
  isAdding: boolean;
  setIsAdding: Setter<boolean>;
}

export const paymentMethodsStore = createScopedStore<PaymentMethodsState>(
  (set) => ({
    isAdding: false,
    setIsAdding: fieldSetter(set, "isAdding"),
  }),
);
