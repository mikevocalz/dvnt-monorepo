/**
 * Purchase-flow state for the native Sneaky Lynk IAP paywall
 * (SneakySubscriptionModal). Sibling of the membership paywall's
 * membership-purchase-store — kept separate so a Sneaky purchase mid-flight
 * never collides with a membership purchase's activation watch.
 *
 * Zustand per store rules — no useState for business state. Deliberately NOT
 * persisted: an in-flight or "activating" purchase must not be resurrected
 * from MMKV after a cold start — on relaunch the DB row (written by the RC
 * webhook) is the truth and useEntitlements reflects it.
 *
 * Lifecycle: idle → purchasing (store sheet up) → activating (store purchase
 * succeeded, waiting for revenuecat-webhook → membership_subscriptions →
 * entitlements refetch) → idle once the plan appears. Restore has its own
 * flag so both buttons can't run concurrently.
 */
import { create } from "zustand";
import type { PlanKey } from "@dvnt/app/lib/subscription";

interface SneakyPurchaseState {
  /** Tier whose store purchase sheet is currently up. */
  purchasingPlanKey: PlanKey | null;
  /** Tier bought on the store; waiting for the webhook-written DB row. */
  activatingPlanKey: PlanKey | null;
  /** The activation wait ran past its limit. The purchase is still pending
   *  confirmation: the plan key stays so a late entitlement completes it. */
  activationOverdue: boolean;
  restoring: boolean;
  error: string | null;
  /** Neutral outcome copy — a restore that found nothing is an answer, not
   *  an error, and must not wear the red banner. */
  notice: string | null;
  /** A restore came back with an entitlement; we are waiting for the RC
   *  webhook to write the row useEntitlements reads. */
  restoreSettling: boolean;

  startPurchase: (planKey: PlanKey) => void;
  purchaseSucceeded: (planKey: PlanKey) => void;
  purchaseCancelled: () => void;
  purchaseFailed: (message: string) => void;
  /** Entitlements now show the purchased plan — activation complete. */
  activationConfirmed: () => void;
  markActivationOverdue: () => void;
  setRestoring: (restoring: boolean) => void;
  setNotice: (notice: string | null) => void;
  setRestoreSettling: (settling: boolean) => void;
  clearError: () => void;
}

export const useSneakyPurchaseStore = create<SneakyPurchaseState>()((set) => ({
  purchasingPlanKey: null,
  activatingPlanKey: null,
  activationOverdue: false,
  restoring: false,
  error: null,
  notice: null,
  restoreSettling: false,

  startPurchase: (planKey) =>
    set({ purchasingPlanKey: planKey, error: null, notice: null }),
  purchaseSucceeded: (planKey) =>
    set({ purchasingPlanKey: null, activatingPlanKey: planKey, activationOverdue: false, error: null }),
  purchaseCancelled: () => set({ purchasingPlanKey: null }),
  purchaseFailed: (message) =>
    set({ purchasingPlanKey: null, error: message }),
  activationConfirmed: () => set({ activatingPlanKey: null, activationOverdue: false }),
  markActivationOverdue: () => set({ activationOverdue: true }),
  setRestoring: (restoring) => set({ restoring }),
  setNotice: (notice) => set({ notice }),
  setRestoreSettling: (restoreSettling) => set({ restoreSettling }),
  clearError: () => set({ error: null, notice: null }),
}));
