import { create } from "zustand";
import type { ConnectAccount, PayoutSummary } from "@dvnt/app/lib/types/payments";
import { registerUserDataReset } from "@dvnt/app/lib/utils/user-data-reset";

export interface FinanceSnapshot {
  account: ConnectAccount;
  payoutSummary: PayoutSummary | null;
}

/**
 * Loaded Finance data for the signed-in organizer (web). Every write names the
 * viewer it belongs to, and readers ignore a snapshot whose `ownerId` is not
 * the current viewer, so one account's balances never render for another.
 * Sign-out and account switches also clear it via `registerUserDataReset`.
 */
interface HostFinanceUIState {
  ownerId: string | null;
  snapshot: FinanceSnapshot | null;
  loading: boolean;
  loadError: boolean;
  onboardingError: boolean;
  reloadToken: number;
  begin: (ownerId: string) => void;
  resolve: (ownerId: string, snapshot: FinanceSnapshot) => void;
  fail: (ownerId: string) => void;
  retry: () => void;
  setOnboardingError: (value: boolean) => void;
  reset: () => void;
}

const initial = { ownerId: null, snapshot: null, loading: true, loadError: false, onboardingError: false };

export const useHostFinanceUIStore = create<HostFinanceUIState>((set, get) => ({
  ...initial,
  reloadToken: 0,
  begin: (ownerId) => set(get().ownerId === ownerId
    ? { loading: true, loadError: false, onboardingError: false }
    : { ...initial, ownerId }),
  resolve: (ownerId, snapshot) => { if (get().ownerId === ownerId) set({ snapshot, loading: false, loadError: false }); },
  fail: (ownerId) => { if (get().ownerId === ownerId) set({ snapshot: null, loading: false, loadError: true }); },
  retry: () => set((s) => ({ loading: true, loadError: false, reloadToken: s.reloadToken + 1 })),
  setOnboardingError: (onboardingError) => set({ onboardingError }),
  reset: () => set(initial),
}));

registerUserDataReset(() => useHostFinanceUIStore.getState().reset());
