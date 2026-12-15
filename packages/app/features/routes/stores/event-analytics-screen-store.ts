import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/**
 * Export-in-flight flag on the event analytics screen (`events/[id]/analytics`).
 * Kept per mount so a second analytics screen in the stack, or a revisit while
 * an earlier export is still finishing, starts with the button enabled.
 */
export interface EventAnalyticsScreenState {
  isExporting: boolean;
  setIsExporting: Setter<boolean>;
}

export const eventAnalyticsScreenStore =
  createScopedStore<EventAnalyticsScreenState>(
    (set) => ({
      isExporting: false,
      setIsExporting: fieldSetter(set, "isExporting"),
    }),
    "eventAnalyticsScreenStore",
  );
