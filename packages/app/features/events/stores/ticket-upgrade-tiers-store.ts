import { create } from "zustand";
import type { TicketTypeRecord } from "@dvnt/app/lib/api/ticket-types";

/**
 * Tier list the web Ticket Upgrade screen loads with
 * `ticketTypesApi.getByEvent` (the same call native makes). Null until the
 * first load resolves; reset when the screen unmounts.
 */
interface TicketUpgradeTiersState {
  allTiers: TicketTypeRecord[] | null;
  setAllTiers: (v: TicketTypeRecord[] | null) => void;
  reset: () => void;
}

export const useTicketUpgradeTiersStore = create<TicketUpgradeTiersState>((set) => ({
  allTiers: null,
  setAllTiers: (v) => set({ allTiers: v }),
  reset: () => set({ allTiers: null }),
}));
