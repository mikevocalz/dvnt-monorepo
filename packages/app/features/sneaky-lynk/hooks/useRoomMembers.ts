import { useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { videoApi } from "../../video/api";
import type { RoomMember } from "../../video/types";
import { createRoomMembersStore, type RoomMembersState } from "../stores/room-members-store.ts";

const EMPTY_MEMBERS: RoomMember[] = [];

/** A roster belongs to an admitted room/account, never the previous screen. */
export function useRoomMembers(roomId: string, userId: string | undefined, enabled: boolean) {
  const key = enabled && userId ? JSON.stringify([roomId, userId]) : "";
  const storeRef = useRef<StoreApi<RoomMembersState> | null>(null);
  if (storeRef.current === null) storeRef.current = createRoomMembersStore();
  const store = storeRef.current;
  const stateKey = useStore(store, (s) => s.key);
  const members = useStore(store, (s) => s.members);
  const error = useStore(store, (s) => s.error);
  const ready = useStore(store, (s) => s.ready);
  const installedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!key) return;
    installedKey.current = key;
    const { begin, sync, fail } = store.getState();
    begin(key);
    let active = true;
    const unsubscribe = videoApi.subscribeToMembers(roomId, () => {}, {
      onSync: (next) => { if (active) sync(key, next); },
      onError: () => { if (active) fail(key); },
    });
    return () => { active = false; installedKey.current = null; unsubscribe(); };
  }, [key, roomId, store]);
  const current = !!key && installedKey.current === key && stateKey === key;
  return { members: current ? members : EMPTY_MEMBERS, error: current && error, ready: current && ready };
}
