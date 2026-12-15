import { createStore, type StoreApi } from "zustand/vanilla";
import type { CompResult } from "@dvnt/app/lib/api/privileged";
import type { CompQuantity } from "@dvnt/app/lib/tickets/comp-recipients";

export interface CompTier {
  id: string;
  name: string;
  tier?: string;
  price_cents?: number;
  quantity_total?: number | null;
  quantity_sold?: number | null;
  is_active?: boolean;
}

/**
 * Form state for one native comp-tickets modal. The tier list is the result
 * of the modal's own `getTicketTypes` call on open (null while it loads).
 * The attendees screen can stack in the native navigator, so each modal owns
 * its own store.
 */
export interface CompTicketsModalState {
  tiers: CompTier[] | null;
  quantity: CompQuantity;
  tierId: string | null;
  recipientsRaw: string;
  note: string;
  sending: boolean;
  result: CompResult | null;
  setTiers: (v: CompTier[] | null) => void;
  setQuantity: (v: CompQuantity) => void;
  setTierId: (v: string | null) => void;
  setRecipientsRaw: (v: string) => void;
  /** Append a picked phone number after a comma, or start the list with it. */
  appendRecipient: (value: string) => void;
  setNote: (v: string) => void;
  setSending: (v: boolean) => void;
  setResult: (v: CompResult | null) => void;
  /** Opening the modal: no result, tiers reloading, first quantity, empty recipients and note. */
  resetForOpen: () => void;
}

export function createCompTicketsModalStore(): StoreApi<CompTicketsModalState> {
  return createStore<CompTicketsModalState>()((set) => ({
    tiers: null,
    quantity: 1,
    tierId: null,
    recipientsRaw: "",
    note: "",
    sending: false,
    result: null,
    setTiers: (v) => set({ tiers: v }),
    setQuantity: (v) => set({ quantity: v }),
    setTierId: (v) => set({ tierId: v }),
    setRecipientsRaw: (v) => set({ recipientsRaw: v }),
    appendRecipient: (value) =>
      set((s) => ({
        recipientsRaw: s.recipientsRaw.trim() ? `${s.recipientsRaw.trim()}, ${value}` : value,
      })),
    setNote: (v) => set({ note: v }),
    setSending: (v) => set({ sending: v }),
    setResult: (v) => set({ result: v }),
    resetForOpen: () =>
      set({ result: null, tiers: null, tierId: null, quantity: 1, recipientsRaw: "", note: "" }),
  }));
}
