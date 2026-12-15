import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createRoomEntryScopeStore, type RoomEntryScopeState } from "../stores/room-entry-scope-store";

/** A render-time boundary around the effect-driven, shared room UI store.
 * A previous account's connected phase must never mount a new account's room
 * before the parent lookup effect resets that store. Lifecycle state stays with
 * this hook instance.
 */
export function useRoomEntryScope(scope: string) {
  const currentScope = useRef(scope);
  currentScope.current = scope;
  const initializedRef = useRef<string | null>(null);
  const mounted = useRef(true);
  const storeRef = useRef<StoreApi<RoomEntryScopeState> | null>(null);
  if (storeRef.current === null) storeRef.current = createRoomEntryScopeStore();
  const store = storeRef.current;
  const initializedScope = useStore(store, (s) => s.initializedScope);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const initialize = useCallback(() => {
    if (!mounted.current || currentScope.current !== scope) return;
    initializedRef.current = scope;
    store.getState().setInitializedScope(scope);
  }, [scope, store]);
  const isCurrent = useCallback(() => mounted.current && currentScope.current === scope && initializedRef.current === scope, [scope]);
  return { ready: initializedScope === scope, initialize, isCurrent };
}
