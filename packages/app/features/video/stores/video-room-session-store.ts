import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomMember } from "../types";

export interface VideoRoomRoster {
  /** The admission (room + account) this roster state belongs to. */
  key: string;
  ready: boolean;
  error: boolean;
}

/** One `useVideoRoom` call's admission and roster. Module state in
 *  `useVideoRoomStore` describes the room; this describes the call's own
 *  admission, so a new mount or another account never inherits it. */
export interface VideoRoomSessionState {
  admittedKey: string | null;
  members: RoomMember[];
  roster: VideoRoomRoster;
  setAdmittedKey: (admittedKey: string | null) => void;
  setMembers: (members: RoomMember[]) => void;
  /** A join for `key` has started: nothing is known about its roster yet. */
  beginRoster: (key: string) => void;
  /** A full roster snapshot for `key`. */
  syncRoster: (key: string, members: RoomMember[]) => void;
  /** A roster refresh for `key` failed. Keeps readiness the same key already had. */
  failRoster: (key: string) => void;
  reset: () => void;
}

const initialVideoRoomSessionState = () => ({
  admittedKey: null as string | null,
  members: [] as RoomMember[],
  roster: { key: "", ready: false, error: false } as VideoRoomRoster,
});

export function createVideoRoomSessionStore(): StoreApi<VideoRoomSessionState> {
  return createStore<VideoRoomSessionState>()((set) => ({
    ...initialVideoRoomSessionState(),
    setAdmittedKey: (admittedKey) => set({ admittedKey }),
    setMembers: (members) => set({ members }),
    beginRoster: (key) => set({ roster: { key, ready: false, error: false } }),
    syncRoster: (key, members) => set({ members, roster: { key, ready: true, error: false } }),
    failRoster: (key) => set((s) => ({ roster: { key, ready: s.roster.key === key && s.roster.ready, error: true } })),
    reset: () => set(initialVideoRoomSessionState()),
  }));
}
