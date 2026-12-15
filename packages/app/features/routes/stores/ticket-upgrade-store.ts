import type { TicketTypeRecord } from "@dvnt/app/lib/api/ticket-types";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type UpgradeState = "idle" | "redirecting" | "success";

/** Tier list, selection and checkout lifecycle on the ticket upgrade screen (`(protected)/ticket/upgrade/[id]`), one instance per mounted ticket. */
export interface TicketUpgradeState {
  allTiers: TicketTypeRecord[] | null;
  selectedTierId: string | null;
  isConfirming: boolean;
  upgradeState: UpgradeState;
  setAllTiers: Setter<TicketTypeRecord[] | null>;
  setSelectedTierId: Setter<string | null>;
  setIsConfirming: Setter<boolean>;
  setUpgradeState: Setter<UpgradeState>;
}

export const ticketUpgradeStore = createScopedStore<TicketUpgradeState>(
  (set) => ({
    allTiers: null,
    selectedTierId: null,
    isConfirming: false,
    upgradeState: "idle",
    setAllTiers: fieldSetter(set, "allTiers"),
    setSelectedTierId: fieldSetter(set, "selectedTierId"),
    setIsConfirming: fieldSetter(set, "isConfirming"),
    setUpgradeState: fieldSetter(set, "upgradeState"),
  }),
  "ticketUpgradeStore",
);
