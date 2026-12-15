/** Browser device inventory only. Never requests capture or stores device IDs
 * outside this room's in-memory UI lifetime. Missing devices stay explicit;
 * never silently substitute a different camera for a person's reviewed choice. */
import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { createMediaDevicesStore, type MediaDevicesState } from "../stores/media-devices-store";

export function useMediaDevices(refreshKey?: unknown) {
  const storeRef = useRef<StoreApi<MediaDevicesState> | null>(null);
  if (storeRef.current === null) storeRef.current = createMediaDevicesStore();
  const store = storeRef.current;
  const devices = useStore(store, (s) => s.devices);
  const error = useStore(store, (s) => s.error);
  const revision = useStore(store, (s) => s.revision);
  const refresh = useCallback(() => store.getState().bumpRevision(), [store]);
  useEffect(() => {
    let current = true;
    let request = 0;
    const media = navigator.mediaDevices;
    const { setDevices, setError } = store.getState();
    const update = async () => {
      const id = ++request;
      try {
        if (!media?.enumerateDevices) throw new Error("unavailable");
        const list = await media.enumerateDevices();
        if (current && id === request) { setDevices(list); setError(null); }
      } catch {
        if (current && id === request) setError("Device names aren't available. Check browser permissions, then refresh.");
      }
    };
    void update();
    media?.addEventListener?.("devicechange", update);
    return () => { current = false; media?.removeEventListener?.("devicechange", update); };
  }, [refreshKey, revision, store]);
  return { devices, error, refresh };
}
