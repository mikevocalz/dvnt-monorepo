import { createStore, type StoreApi } from "zustand/vanilla";
import type { JoinRoomResponse } from "@dvnt/app/features/video/types";

export type GenesisAdmissionPhase = "joining" | "admitted" | "waiting" | "error" | "ended" | "suspended";
export interface GenesisAdmission {
  scope: string;
  /** Forces new capture opt-in even if pause/resume renders were batched. */
  generation?: number;
  phase: GenesisAdmissionPhase;
  data: JoinRoomResponse | null;
  message: string | null;
}

/** One `useGenesisRoomAdmission` call's admission, account epoch and
 *  foreground/transport facts. */
export interface GenesisRoomAdmissionState {
  /** Bumped when the signed-in account changes under this admission. */
  accountEpoch: number;
  leaving: boolean;
  foreground: boolean;
  connectionStatus: string;
  admission: GenesisAdmission;
  bumpAccountEpoch: () => void;
  setLeaving: (leaving: boolean) => void;
  setForeground: (foreground: boolean) => void;
  setConnectionStatus: (connectionStatus: string) => void;
  setAdmission: (admission: GenesisAdmission) => void;
  /** Derives the next admission from the current one. */
  updateAdmission: (update: (previous: GenesisAdmission) => GenesisAdmission) => void;
  reset: () => void;
}

/** `scope` and `foreground` are the first render's values. */
export function createGenesisRoomAdmissionStore(initial: { scope: string; foreground: boolean }): StoreApi<GenesisRoomAdmissionState> {
  const initialState = () => ({
    accountEpoch: 0,
    leaving: false,
    foreground: initial.foreground,
    connectionStatus: "connecting",
    admission: { scope: initial.scope, phase: "joining", data: null, message: null } as GenesisAdmission,
  });
  return createStore<GenesisRoomAdmissionState>()((set) => ({
    ...initialState(),
    bumpAccountEpoch: () => set((s) => ({ accountEpoch: s.accountEpoch + 1 })),
    setLeaving: (leaving) => set({ leaving }),
    setForeground: (foreground) => set({ foreground }),
    setConnectionStatus: (connectionStatus) => set({ connectionStatus }),
    setAdmission: (admission) => set({ admission }),
    updateAdmission: (update) => set((s) => ({ admission: update(s.admission) })),
    reset: () => set(initialState()),
  }));
}
