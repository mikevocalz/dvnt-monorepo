import { create } from "zustand";
import type { Dispute, PaginatedResponse } from "@dvnt/app/lib/types/payments";
import { mergeDisputePages } from "@dvnt/app/lib/payments/organizer-disputes";
import { registerUserDataReset } from "@dvnt/app/lib/utils/user-data-reset";

/**
 * Transient UI state for the Host Disputes screens (web and app): the loaded
 * queue for the signed-in organizer, paging state and the selected case.
 * Zustand only, never useState (project rule). Results are keyed by viewer,
 * and sign-out or an account switch clears the store through
 * `registerUserDataReset`, so a previous account's cases never render.
 */
interface HostDisputesUIState {
  ownerId: string | null;
  result: PaginatedResponse<Dispute> | null;
  failed: boolean;
  /** A first-page request is in flight (initial load or refresh). */
  pending: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  reloadToken: number;
  selectedId: string | null;
  begin: (ownerId: string) => void;
  resolve: (ownerId: string, result: PaginatedResponse<Dispute>) => void;
  fail: (ownerId: string) => void;
  /** Marks a "Load more" request; returns the cursor to fetch, or null. */
  beginMore: (ownerId: string) => string | null;
  appendPage: (ownerId: string, cursor: string, page: PaginatedResponse<Dispute>) => void;
  failMore: (ownerId: string) => void;
  retry: () => void;
  /** Reload while keeping the current list on screen (pull-to-refresh). */
  refresh: () => void;
  open: (id: string) => void;
  close: () => void;
  reset: () => void;
}

const initial = { ownerId: null, result: null, failed: false, pending: false, loadingMore: false, moreFailed: false, selectedId: null };

export const useHostDisputesUIStore = create<HostDisputesUIState>((set, get) => ({
  ...initial,
  reloadToken: 0,
  begin: (ownerId) => set(get().ownerId === ownerId
    ? { failed: false, pending: true, loadingMore: false, moreFailed: false }
    : { ...initial, ownerId, pending: true }),
  resolve: (ownerId, result) => { if (get().ownerId === ownerId) set({ result, failed: false, pending: false }); },
  fail: (ownerId) => { if (get().ownerId === ownerId) set({ result: null, failed: true, pending: false }); },
  beginMore: (ownerId) => {
    const s = get();
    const cursor = s.result?.hasMore ? s.result.cursor : undefined;
    if (s.ownerId !== ownerId || s.loadingMore || !cursor) return null;
    set({ loadingMore: true, moreFailed: false });
    return cursor;
  },
  appendPage: (ownerId, cursor, page) => {
    const s = get();
    // Drop a page that no longer follows what's loaded (refresh or switch).
    if (s.ownerId !== ownerId || !s.result || s.result.cursor !== cursor) return;
    set({ result: mergeDisputePages(s.result, page), loadingMore: false });
  },
  failMore: (ownerId) => { if (get().ownerId === ownerId) set({ loadingMore: false, moreFailed: true }); },
  retry: () => set((s) => ({ result: null, failed: false, reloadToken: s.reloadToken + 1 })),
  refresh: () => set((s) => ({ reloadToken: s.reloadToken + 1 })),
  open: (id) => set({ selectedId: id }),
  close: () => set({ selectedId: null }),
  reset: () => set(initial),
}));

registerUserDataReset(() => useHostDisputesUIStore.getState().reset());
