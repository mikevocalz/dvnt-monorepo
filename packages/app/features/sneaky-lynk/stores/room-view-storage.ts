/**
 * Web: the view store persists in localStorage. Kept apart from the app's
 * MMKV adapter so the web bundle never pulls react-native-mmkv. Storage that
 * throws (private mode, blocked site data) leaves the defaults in place.
 */
import { createJSONStorage } from "zustand/middleware";

export const roomViewStorage = createJSONStorage(() => {
  try {
    if (typeof window !== "undefined" && window.localStorage) return window.localStorage;
  } catch {
    // Fall through to storage that keeps nothing.
  }
  return { getItem: () => null, setItem: () => {}, removeItem: () => {} };
});
