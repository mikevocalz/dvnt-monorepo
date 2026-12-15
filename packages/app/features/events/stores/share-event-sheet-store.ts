import { createStore, type StoreApi } from "zustand/vanilla";

export type ShareEventUserResult = {
  id: string;
  authId: string;
  username: string;
  name: string;
  avatar: string;
};

/**
 * Search draft, results, per-member send flag and private-event guest picks
 * for one native share sheet. Event screens can stack, so each sheet owns its
 * own store.
 */
export interface ShareEventSheetState {
  query: string;
  results: ShareEventUserResult[];
  searching: boolean;
  /** Member id a DM share is being sent to, or null. */
  sendingTo: string | null;
  selected: Map<string, ShareEventUserResult>;
  inviting: boolean;
  setQuery: (v: string) => void;
  setResults: (v: ShareEventUserResult[]) => void;
  setSearching: (v: boolean) => void;
  setSendingTo: (v: string | null) => void;
  toggleSelected: (user: ShareEventUserResult) => void;
  setInviting: (v: boolean) => void;
  /** What closing the sheet clears: query, results and the selection. */
  clearDraft: () => void;
}

export function createShareEventSheetStore(): StoreApi<ShareEventSheetState> {
  return createStore<ShareEventSheetState>()((set) => ({
    query: "",
    results: [],
    searching: false,
    sendingTo: null,
    selected: new Map(),
    inviting: false,
    setQuery: (v) => set({ query: v }),
    setResults: (v) => set({ results: v }),
    setSearching: (v) => set({ searching: v }),
    setSendingTo: (v) => set({ sendingTo: v }),
    toggleSelected: (user) =>
      set((s) => {
        const next = new Map(s.selected);
        if (next.has(user.id)) next.delete(user.id);
        else next.set(user.id, user);
        return { selected: next };
      }),
    setInviting: (v) => set({ inviting: v }),
    clearDraft: () => set({ query: "", results: [], selected: new Map() }),
  }));
}
