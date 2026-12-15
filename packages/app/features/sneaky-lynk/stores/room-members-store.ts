import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomMember } from "../../video/types";

/** One roster snapshot, owned by one `useRoomMembers` call. `key` names the
 *  room/account it belongs to, so a late callback from a previous room or
 *  account can never be read as this one's roster. */
export interface RoomMembersState {
  key: string;
  members: RoomMember[];
  error: boolean;
  ready: boolean;
  /** A new subscription for `key`: nothing known yet. */
  begin: (key: string) => void;
  /** A full roster snapshot for `key`. */
  sync: (key: string, members: RoomMember[]) => void;
  /** A refresh for `key` failed. Keeps the last good roster of the same key. */
  fail: (key: string) => void;
  reset: () => void;
}

const initialRoomMembersState = { key: "", members: [] as RoomMember[], error: false, ready: false };

export function createRoomMembersStore(): StoreApi<RoomMembersState> {
  return createStore<RoomMembersState>()((set) => ({
    ...initialRoomMembersState,
    begin: (key) => set({ key, members: [], ready: false, error: false }),
    sync: (key, members) => set({ key, members, error: false, ready: true }),
    fail: (key) => set((s) => ({ key, members: s.key === key ? s.members : [], ready: s.key === key && s.ready, error: true })),
    reset: () => set(initialRoomMembersState),
  }));
}
