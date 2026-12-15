import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Portal and upgrade-sheet flags on the Sneaky Lynk billing screen (`sneaky-lynk/billing`). */
export interface SneakyLynkBillingState {
  isPortalLoading: boolean;
  showUpgradeModal: boolean;
  setIsPortalLoading: Setter<boolean>;
  setShowUpgradeModal: Setter<boolean>;
}

export const sneakyLynkBillingStore = createScopedStore<SneakyLynkBillingState>(
  (set) => ({
    isPortalLoading: false,
    showUpgradeModal: false,
    setIsPortalLoading: fieldSetter(set, "isPortalLoading"),
    setShowUpgradeModal: fieldSetter(set, "showUpgradeModal"),
  }),
  "sneakyLynkBillingStore",
);
