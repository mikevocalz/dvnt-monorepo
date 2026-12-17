import { create } from "zustand";

/**
 * Web event-detail UI state. Zustand, not component state. Drives the menu popover
 * plus the checkout sheet, review composer, translation toggle, upgrade sheet,
 * and promo-code field — every transient flag the event-detail web screen
 * needs to reach parity with the native source.
 */
interface EventDetailUiState {
  // ⋯ header menu popover
  menuOpen: boolean;
  setMenuOpen: (open: boolean) => void;

  // Guest-invite sheet (private events — a copied link cannot open one)
  inviteOpen: boolean;
  setInviteOpen: (open: boolean) => void;

  manualShare: { eventId: string; url: string } | null;
  setManualShare: (value: { eventId: string; url: string } | null) => void;

  // Ticket checkout sheet
  checkoutOpen: boolean;
  setCheckoutOpen: (open: boolean) => void;

  /** B3: deferred ID-verification interstitial (age-gated RSVP/tickets). */
  verifyOpen: boolean;
  setVerifyOpen: (open: boolean) => void;
  selectedTierId: string | null;
  setSelectedTierId: (id: string | null) => void;
  ticketQty: number;
  setTicketQty: (qty: number) => void;
  promoCode: string;
  setPromoCode: (code: string) => void;
  // Validated promo result (for the checkout sheet's discount line). The server
  // re-validates at charge; this only drives the buyer-facing display.
  appliedPromo: {
    type: "percent" | "fixed_cents" | "bogo";
    value: number;
    code: string;
  } | null;
  setAppliedPromo: (
    p: { type: "percent" | "fixed_cents" | "bogo"; value: number; code: string } | null,
  ) => void;
  promoError: string | null;
  setPromoError: (e: string | null) => void;
  promoApplying: boolean;
  setPromoApplying: (v: boolean) => void;

  // Locked-tier unlock ("Have a code?"). Validation is SERVER-side — these
  // hold only the affordance state + the tier ids the server has unlocked.
  unlockOpen: boolean;
  setUnlockOpen: (open: boolean) => void;
  unlockCodeInput: string;
  setUnlockCodeInput: (code: string) => void;
  unlockError: string | null;
  setUnlockError: (e: string | null) => void;
  unlockBusy: boolean;
  setUnlockBusy: (v: boolean) => void;
  unlockedTierIds: string[];
  addUnlockedTierIds: (ids: string[]) => void;

  // Upgrade confirmation sheet — holds the tier id being upgraded to
  upgradeTierId: string | null;
  setUpgradeTierId: (id: string | null) => void;

  // Write-a-review dialog
  reviewOpen: boolean;
  setReviewOpen: (open: boolean) => void;
  reviewRating: number;
  setReviewRating: (rating: number) => void;
  reviewText: string;
  setReviewText: (text: string) => void;

  // Translation toggle
  translated: boolean;
  setTranslated: (v: boolean) => void;

  // WS-9 host destructive/lifecycle actions — which confirm dialog is open
  // (null = none). `delete_blocked` is the paid-tickets redirect that routes
  // the host to Cancel. Business state, so it lives here (never component state).
  hostAction: null | "cancel" | "postpone" | "resume" | "delete" | "delete_blocked";
  setHostAction: (
    a: null | "cancel" | "postpone" | "resume" | "delete" | "delete_blocked",
  ) => void;
  hostActionBusy: boolean;
  setHostActionBusy: (v: boolean) => void;

  reset: () => void;
}

export const useEventDetailUiStore = create<EventDetailUiState>((set) => ({
  menuOpen: false,
  setMenuOpen: (menuOpen) => set({ menuOpen }),

  inviteOpen: false,
  setInviteOpen: (inviteOpen) => set({ inviteOpen }),

  manualShare: null,
  setManualShare: (manualShare) => set({ manualShare }),

  checkoutOpen: false,
  setCheckoutOpen: (checkoutOpen) => set({ checkoutOpen }),

  verifyOpen: false,
  setVerifyOpen: (verifyOpen) => set({ verifyOpen }),
  selectedTierId: null,
  setSelectedTierId: (selectedTierId) => set({ selectedTierId }),
  ticketQty: 1,
  setTicketQty: (ticketQty) => set({ ticketQty: Math.max(1, ticketQty) }),
  promoCode: "",
  setPromoCode: (promoCode) => set({ promoCode }),
  appliedPromo: null,
  setAppliedPromo: (appliedPromo) => set({ appliedPromo }),
  promoError: null,
  setPromoError: (promoError) => set({ promoError }),
  promoApplying: false,
  setPromoApplying: (promoApplying) => set({ promoApplying }),

  unlockOpen: false,
  setUnlockOpen: (unlockOpen) => set({ unlockOpen }),
  unlockCodeInput: "",
  setUnlockCodeInput: (unlockCodeInput) => set({ unlockCodeInput }),
  unlockError: null,
  setUnlockError: (unlockError) => set({ unlockError }),
  unlockBusy: false,
  setUnlockBusy: (unlockBusy) => set({ unlockBusy }),
  unlockedTierIds: [],
  addUnlockedTierIds: (ids) =>
    set((s) => ({
      unlockedTierIds: Array.from(new Set([...s.unlockedTierIds, ...ids])),
    })),

  upgradeTierId: null,
  setUpgradeTierId: (upgradeTierId) => set({ upgradeTierId }),

  reviewOpen: false,
  setReviewOpen: (reviewOpen) => set({ reviewOpen }),
  reviewRating: 5,
  setReviewRating: (reviewRating) => set({ reviewRating }),
  reviewText: "",
  setReviewText: (reviewText) => set({ reviewText }),

  translated: false,
  setTranslated: (translated) => set({ translated }),

  hostAction: null,
  setHostAction: (hostAction) => set({ hostAction }),
  hostActionBusy: false,
  setHostActionBusy: (hostActionBusy) => set({ hostActionBusy }),

  reset: () =>
    set({
      menuOpen: false,
      inviteOpen: false,
      manualShare: null,
      verifyOpen: false,
      checkoutOpen: false,
      selectedTierId: null,
      ticketQty: 1,
      promoCode: "",
      appliedPromo: null,
      promoError: null,
      promoApplying: false,
      unlockOpen: false,
      unlockCodeInput: "",
      unlockError: null,
      unlockBusy: false,
      unlockedTierIds: [],
      upgradeTierId: null,
      reviewOpen: false,
      reviewRating: 5,
      reviewText: "",
      translated: false,
      hostAction: null,
      hostActionBusy: false,
    }),
}));
