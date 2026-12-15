import { createScopedStore, fieldSetter, type Setter } from "./scoped-store.ts";

/** Open flag of one collapsible event section on the host dashboard (`events/host`); one instance per section. */
export interface HostDashboardSectionState {
  open: boolean;
  setOpen: Setter<boolean>;
}

export const hostDashboardSectionStore =
  createScopedStore<HostDashboardSectionState>(
    (set) => ({
      open: false,
      setOpen: fieldSetter(set, "open"),
    }),
    "hostDashboardSectionStore",
  );
