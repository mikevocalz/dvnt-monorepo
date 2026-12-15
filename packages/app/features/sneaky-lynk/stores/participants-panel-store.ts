import { createStore, type StoreApi } from "zustand/vanilla";

/** The web participants panel's search field. */
export interface ParticipantsPanelState {
  search: string;
  setSearch: (search: string) => void;
  reset: () => void;
}

export function createParticipantsPanelStore(): StoreApi<ParticipantsPanelState> {
  return createStore<ParticipantsPanelState>()((set) => ({
    search: "",
    setSearch: (search) => set({ search }),
    reset: () => set({ search: "" }),
  }));
}
