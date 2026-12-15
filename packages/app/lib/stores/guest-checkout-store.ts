/**
 * Guest paid-checkout sheet state (Phase 5.6.3). Collects buyer email/name/phone/qty
 * for a tier, then guest-checkout returns a hosted Stripe URL we redirect to.
 * Zustand, no component state (matches the other event-detail UI stores).
 */
import { create } from "zustand";
import { getPendingPromoterRef } from "./promoter-ref-store";
import type { GuestCheckoutQuote } from "../tickets/guest-checkout-quote";

interface GuestCheckoutState {
  open: boolean;
  eventId: string;
  eventTitle: string;
  tierId: string;
  tierName: string;
  priceCents: number;
  email: string;
  name: string;
  username: string;
  phone: string;
  birthday: string;
  birthdayError: string | null;
  quantity: number;
  attendeeNames: string[];
  /** off | optional | required — fetched from the event when the sheet opens. */
  nameRequirement: string;
  refundPolicy: string;
  refundDaysBefore: number | null;
  codeDraft: string;
  discountCode: string;
  trackedPromoterCode: string;
  quote: GuestCheckoutQuote | null;
  quoteSelectionKey: string;
  quoteLoading: boolean;
  quoteError: string | null;
  quoteRevision: number;
  loading: boolean;
  error: string | null;
  /** Set when a $0 tier issued directly (no Stripe redirect). */
  done: boolean;
  resultCount: number;
  /** One UUID per sheet open — the order's idempotency key, so a
      double-tapped Confirm returns the same tickets instead of dupes. */
  requestKey: string;

  openSheet: (args: {
    eventId: string;
    eventTitle: string;
    tierId: string;
    tierName: string;
    priceCents: number;
  }) => void;
  close: () => void;
  patch: (p: Partial<GuestCheckoutState>) => void;
  setAttendeeName: (i: number, v: string) => void;
}

const base = {
  open: false,
  eventId: "",
  eventTitle: "",
  tierId: "",
  tierName: "",
  priceCents: 0,
  email: "",
  name: "",
  username: "",
  phone: "",
  birthday: "",
  birthdayError: null as string | null,
  quantity: 1,
  attendeeNames: [] as string[],
  nameRequirement: "off",
  refundPolicy: "before_event",
  refundDaysBefore: null as number | null,
  codeDraft: "",
  discountCode: "",
  trackedPromoterCode: "",
  quote: null as GuestCheckoutQuote | null,
  quoteSelectionKey: "",
  quoteLoading: false,
  quoteError: null as string | null,
  quoteRevision: 0,
  loading: false,
  error: null as string | null,
  done: false,
  resultCount: 0,
  requestKey: "",
};

export const useGuestCheckoutStore = create<GuestCheckoutState>((set) => ({
  ...base,
  openSheet: (a) =>
    set({
      ...base,
      open: true,
      requestKey:
        typeof crypto !== "undefined" && crypto.randomUUID
          ? crypto.randomUUID()
          : `gc-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      ...a,
      trackedPromoterCode: getPendingPromoterRef(a.eventId) ?? "",
    }),
  close: () => set({ open: false, birthday: "", birthdayError: null }),
  patch: (p) => set(p),
  setAttendeeName: (i, v) =>
    set((s) => {
      const names = [...s.attendeeNames];
      names[i] = v;
      return { attendeeNames: names };
    }),
}));
