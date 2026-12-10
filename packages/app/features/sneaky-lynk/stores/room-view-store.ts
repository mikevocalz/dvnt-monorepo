/**
 * Each person's stage choices, shared by the app and web rooms: view,
 * density and the two hides are remembered per signed-in user (07-handoff
 * section 4.1, "Remembered"); the page and pins last for this Lynk only.
 * The rules for applying them live in `ui/room-stage-model.ts`.
 */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { roomViewStorage } from "./room-view-storage";
import type { Density, ViewName } from "../ui/room-layout";
import { DEFAULT_VIEW_PREFS, type ViewPrefs } from "../ui/room-stage-model";
import { pinPerson, setPrefs } from "./room-view-state";

interface RoomViewStore {
  /** Remembered choices by user id. */
  byUser: Record<string, ViewPrefs>;
  /** Zero-based page on the stage, this Lynk only. */
  page: number;
  /** Your pins, oldest first, this Lynk only. */
  pins: string[];
  setView: (userId: string, view: ViewName) => void;
  setDensity: (userId: string, density: Density) => void;
  setHideNoVideo: (userId: string, hide: boolean) => void;
  setHideSelf: (userId: string, hide: boolean) => void;
  setPage: (page: number) => void;
  togglePin: (id: string, limit: number) => void;
  /** Leaving a Lynk drops the page and pins; remembered choices stay. */
  resetRoom: () => void;
}

export const useRoomViewStore = create<RoomViewStore>()(
  persist(
    (set) => ({
      byUser: {},
      page: 0,
      pins: [],
      setView: (userId, view) => set((s) => ({ byUser: setPrefs(s.byUser, userId, { view }), page: 0 })),
      setDensity: (userId, density) => set((s) => ({ byUser: setPrefs(s.byUser, userId, { density }), page: 0 })),
      setHideNoVideo: (userId, hideNoVideo) => set((s) => ({ byUser: setPrefs(s.byUser, userId, { hideNoVideo }) })),
      setHideSelf: (userId, hideSelf) => set((s) => ({ byUser: setPrefs(s.byUser, userId, { hideSelf }) })),
      setPage: (page) => set({ page: Math.max(0, Math.floor(page)) }),
      togglePin: (id, limit) => set((s) => ({ pins: pinPerson(s.pins, id, limit) })),
      resetRoom: () => set({ page: 0, pins: [] }),
    }),
    {
      name: "lynk-room-view",
      storage: roomViewStorage,
      partialize: (s) => ({ byUser: s.byUser }),
    },
  ),
);

/** One user's remembered choices, defaults filled in. */
export function useViewPrefs(userId: string | null | undefined): ViewPrefs {
  return useRoomViewStore((s) => (userId ? s.byUser[userId] : undefined) ?? DEFAULT_VIEW_PREFS);
}
