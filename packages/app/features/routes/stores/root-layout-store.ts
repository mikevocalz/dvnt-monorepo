import { createScopedStore, fieldSetter, type Setter } from "../../../lib/stores/scoped-store";

/** Deferred Stripe publishable key held by the root layout (`_layout`). */
export interface RootLayoutState {
  deferredStripeKey: string;
  setDeferredStripeKey: Setter<string>;
}

export const rootLayoutStore = createScopedStore<RootLayoutState>(
  (set) => ({
    deferredStripeKey: "",
    setDeferredStripeKey: fieldSetter(set, "deferredStripeKey"),
  }),
);
