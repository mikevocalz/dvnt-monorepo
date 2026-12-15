import { createStore, type StoreApi } from "zustand/vanilla";

/** Expanded flag for one `CollapsibleRow`; the event screen renders several at once. */
export interface CollapsibleRowState {
  expanded: boolean;
  toggle: () => void;
}

export function createCollapsibleRowStore(): StoreApi<CollapsibleRowState> {
  return createStore<CollapsibleRowState>()((set) => ({
    expanded: false,
    toggle: () => set((s) => ({ expanded: !s.expanded })),
  }));
}
