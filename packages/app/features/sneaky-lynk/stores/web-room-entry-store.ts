import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomEntryIdentity } from "../api/room-entry-identity";

export interface WebRoomEventDoor {
  scope: string;
  path: string;
  needsTicket: boolean;
  canShare: boolean;
}

/** The web room's entry screen (`SneakyLynkRoomScreen`): room lookup and the
 *  identity choice before anyone is admitted. One store per mounted screen. */
export interface WebRoomEntryState {
  /** Bumped when the signed-in account changes, so the entry scope changes. */
  accountGeneration: number;
  /** Bumped to look the room up again (retry, rejoin, identity check). */
  lookupAttempt: number;
  lookupFailed: boolean;
  entryIdentity: RoomEntryIdentity;
  eventDoor: WebRoomEventDoor | null;
  bumpAccountGeneration: () => void;
  bumpLookupAttempt: () => void;
  setLookupFailed: (lookupFailed: boolean) => void;
  setEntryIdentity: (entryIdentity: RoomEntryIdentity) => void;
  setEventDoor: (eventDoor: WebRoomEventDoor | null) => void;
  reset: () => void;
}

const initialWebRoomEntryState = () => ({
  accountGeneration: 0,
  lookupAttempt: 0,
  lookupFailed: false,
  entryIdentity: { kind: "choice" } as RoomEntryIdentity,
  eventDoor: null as WebRoomEventDoor | null,
});

export function createWebRoomEntryStore(): StoreApi<WebRoomEntryState> {
  return createStore<WebRoomEntryState>()((set) => ({
    ...initialWebRoomEntryState(),
    bumpAccountGeneration: () => set((s) => ({ accountGeneration: s.accountGeneration + 1 })),
    bumpLookupAttempt: () => set((s) => ({ lookupAttempt: s.lookupAttempt + 1 })),
    setLookupFailed: (lookupFailed) => set({ lookupFailed }),
    setEntryIdentity: (entryIdentity) => set({ entryIdentity }),
    setEventDoor: (eventDoor) => set({ eventDoor }),
    reset: () => set(initialWebRoomEntryState()),
  }));
}
