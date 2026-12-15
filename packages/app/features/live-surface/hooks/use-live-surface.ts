/**
 * React hook for managing the DVNT Live Surface.
 * Fetches the payload, pushes it to the native Live Activity bridge,
 * and exposes state for UI consumption.
 */
import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { AppState } from "react-native";

import { fetchLiveSurface } from "../api";
import {
  areLiveActivitiesEnabled,
  endLiveActivity,
  updateLiveActivity,
} from "../native/ios-bridge";
import type { LiveSurfacePayload } from "../types";
import { createLiveSurfaceStore, type LiveSurfaceState } from "../stores/live-surface-store";

interface UseLiveSurfaceOptions {
  /** Auto-fetch on mount and app foreground. Default: true */
  autoFetch?: boolean;
  /** Coordinates for weather. Omit to skip weather. */
  lat?: number;
  lng?: number;
  /** Refresh interval in ms. Default: 15 minutes */
  refreshInterval?: number;
}

interface UseLiveSurfaceReturn {
  payload: LiveSurfacePayload | null;
  isLoading: boolean;
  isLiveActivityEnabled: boolean;
  refresh: () => Promise<void>;
  end: () => void;
}

const FIFTEEN_MINUTES = 15 * 60 * 1000;

export function useLiveSurface(
  opts: UseLiveSurfaceOptions = {},
): UseLiveSurfaceReturn {
  const {
    autoFetch = true,
    lat,
    lng,
    refreshInterval = FIFTEEN_MINUTES,
  } = opts;

  const storeRef = useRef<StoreApi<LiveSurfaceState> | null>(null);
  if (storeRef.current === null) storeRef.current = createLiveSurfaceStore();
  const store = storeRef.current;
  const payload = useStore(store, (s) => s.payload);
  const isLoading = useStore(store, (s) => s.isLoading);
  const isLiveActivityEnabled = useStore(store, (s) => s.isLiveActivityEnabled);
  const { setPayload, setIsLoading, setIsLiveActivityEnabled } = store.getState();
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refresh = useCallback(async () => {
    setIsLoading(true);
    try {
      const [data, enabled] = await Promise.all([
        fetchLiveSurface({ lat, lng }),
        areLiveActivitiesEnabled(),
      ]);
      setIsLiveActivityEnabled(enabled);
      if (data) {
        setPayload(data);
        updateLiveActivity(data);
      }
    } finally {
      setIsLoading(false);
    }
  }, [lat, lng, setPayload, setIsLoading, setIsLiveActivityEnabled]);

  const end = useCallback(() => {
    endLiveActivity();
  }, []);

  // Auto-fetch on mount
  useEffect(() => {
    if (!autoFetch) return;
    refresh();
  }, [autoFetch, refresh]);

  // Refresh on app foreground
  useEffect(() => {
    if (!autoFetch) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => sub.remove();
  }, [autoFetch, refresh]);

  // Periodic refresh
  useEffect(() => {
    if (!autoFetch || refreshInterval <= 0) return;
    intervalRef.current = setInterval(refresh, refreshInterval);
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [autoFetch, refresh, refreshInterval]);

  return { payload, isLoading, isLiveActivityEnabled, refresh, end };
}
