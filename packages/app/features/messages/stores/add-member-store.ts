import { create } from "zustand";

interface AddMemberState {
  query: string;
  addingId: string | null;
  setQuery: (query: string) => void;
  setAddingId: (id: string | null) => void;
  reset: () => void;
}

const initialAddMemberState = {
  query: "",
  addingId: null,
};

export const useAddMemberStore = create<AddMemberState>((set) => ({
  ...initialAddMemberState,
  setQuery: (query) => set({ query }),
  setAddingId: (addingId) => set({ addingId }),
  reset: () => set(initialAddMemberState),
}));
