import { createStore, type StoreApi } from "zustand/vanilla";

/**
 * Email draft, submit flag and form error for one native guest checkout
 * sheet. The rest of the buyer profile lives in the checkout-profile store.
 */
export interface GuestCheckoutSheetState {
  email: string;
  submitting: boolean;
  formError: string | null;
  setEmail: (v: string) => void;
  setSubmitting: (v: boolean) => void;
  setFormError: (v: string | null) => void;
}

export function createGuestCheckoutSheetStore(): StoreApi<GuestCheckoutSheetState> {
  return createStore<GuestCheckoutSheetState>()((set) => ({
    email: "",
    submitting: false,
    formError: null,
    setEmail: (v) => set({ email: v }),
    setSubmitting: (v) => set({ submitting: v }),
    setFormError: (v) => set({ formError: v }),
  }));
}
