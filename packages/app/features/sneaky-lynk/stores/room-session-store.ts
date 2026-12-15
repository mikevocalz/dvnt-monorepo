import { createStore, type StoreApi } from "zustand/vanilla";
import { createSession, type LynkSession } from "../session/machine.ts";

/** One `useRoomSession` call's session machine state. */
export interface RoomSessionState {
  session: LynkSession;
  /** Moves the session to the result of `next(current)`. */
  advance: (next: (current: LynkSession) => LynkSession) => void;
  reset: () => void;
}

export function createRoomSessionStore(): StoreApi<RoomSessionState> {
  return createStore<RoomSessionState>()((set) => ({
    session: createSession(),
    advance: (next) => set((s) => ({ session: next(s.session) })),
    reset: () => set({ session: createSession() }),
  }));
}
