import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomMember } from "../../video/types";

/** One roster snapshot. `key` names the room/account it belongs to, so a late
 *  callback from a previous room or account can never be read as this one's. */
export interface RoomMembersSnapshot {
  key: string;
  members: RoomMember[];
  error: boolean;
  ready: boolean;
}

/** The roster owned by one `useRoomMembers` call. Every delivery replaces the
 *  snapshot object, so a server snapshot re-renders readers even when it
 *  reuses the previous members array. */
export interface RoomMembersState {
  snapshot: RoomMembersSnapshot;
  /** A new subscription for `key`: nothing known yet. */
  begin: (key: string) => void;
  /** A full roster snapshot for `key`. */
  sync: (key: string, members: RoomMember[]) => void;
  /** A refresh for `key` failed. Keeps the last good roster of the same key. */
  fail: (key: string) => void;
  reset: () => void;
}

const emptySnapshot = (): RoomMembersSnapshot => ({ key: "", members: [], error: false, ready: false });

export function createRoomMembersStore(): StoreApi<RoomMembersState> {
  return createStore<RoomMembersState>()((set) => ({
    snapshot: emptySnapshot(),
    begin: (key) => set({ snapshot: { key, members: [], ready: false, error: false } }),
    sync: (key, members) => set({ snapshot: { key, members, error: false, ready: true } }),
    fail: (key) => set(({ snapshot: s }) => ({
      snapshot: { key, members: s.key === key ? s.members : [], ready: s.key === key && s.ready, error: true },
    })),
    reset: () => set({ snapshot: emptySnapshot() }),
  }));
}
