import { create } from "zustand";
import type { Dispute, PaginatedResponse } from "@dvnt/app/lib/types/payments";

/**
 * Transient UI state for the Host Disputes web screen: the loaded queue for
 * the signed-in organizer and the selected case (row → detail Dialog).
 * Zustand only, never useState (project rule). Results are keyed by viewer so
 * a previous account's cases never render after an account switch.
 */
interface HostDisputesUIState {
  ownerId: string | null;
  result: PaginatedResponse<Dispute> | null;
  failed: boolean;
  reloadToken: number;
  selectedId: string | null;
  begin: (ownerId: string) => void;
  resolve: (ownerId: string, result: PaginatedResponse<Dispute>) => void;
  fail: (ownerId: string) => void;
  retry: () => void;
  /** Reload while keeping the current list on screen (pull-to-refresh). */
  refresh: () => void;
  open: (id: string) => void;
  close: () => void;
  reset: () => void;
}

const initial = { ownerId: null, result: null, failed: false, selectedId: null };

export const useHostDisputesUIStore = create<HostDisputesUIState>((set, get) => ({
  ...initial,
  reloadToken: 0,
  begin: (ownerId) => set(get().ownerId === ownerId ? { failed: false } : { ...initial, ownerId }),
  resolve: (ownerId, result) => { if (get().ownerId === ownerId) set({ result, failed: false }); },
  fail: (ownerId) => { if (get().ownerId === ownerId) set({ result: null, failed: true }); },
  retry: () => set((s) => ({ result: null, failed: false, reloadToken: s.reloadToken + 1 })),
  refresh: () => set((s) => ({ reloadToken: s.reloadToken + 1 })),
  open: (id) => set({ selectedId: id }),
  close: () => set({ selectedId: null }),
  reset: () => set(initial),
}));
