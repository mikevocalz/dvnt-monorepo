import { create } from "zustand";

export type InviteGuestResult = {
  id: string;
  authId: string;
  username: string;
  name: string;
  avatar: string;
};

/**
 * Search draft, results and picked guests for the web private-event invite
 * sheet. Cleared whenever the sheet closes and when it unmounts.
 */
interface InviteGuestsSheetState {
  query: string;
  results: InviteGuestResult[];
  searching: boolean;
  selected: Map<string, InviteGuestResult>;
  inviting: boolean;

  setQuery: (v: string) => void;
  setResults: (v: InviteGuestResult[]) => void;
  setSearching: (v: boolean) => void;
  toggleSelected: (user: InviteGuestResult) => void;
  setInviting: (v: boolean) => void;
  /** What closing the sheet clears: query, results and the selection. */
  clearDraft: () => void;
  reset: () => void;
}

export const useInviteGuestsSheetStore = create<InviteGuestsSheetState>((set) => ({
  query: "",
  results: [],
  searching: false,
  selected: new Map(),
  inviting: false,

  setQuery: (v) => set({ query: v }),
  setResults: (v) => set({ results: v }),
  setSearching: (v) => set({ searching: v }),
  toggleSelected: (user) =>
    set((s) => {
      const next = new Map(s.selected);
      if (next.has(user.id)) next.delete(user.id);
      else next.set(user.id, user);
      return { selected: next };
    }),
  setInviting: (v) => set({ inviting: v }),
  clearDraft: () => set({ query: "", results: [], selected: new Map() }),
  reset: () =>
    set({ query: "", results: [], searching: false, selected: new Map(), inviting: false }),
}));
