import { create } from "zustand";

/**
 * Whether this session has seen the display wide.
 *
 * A foldable reports a phone-sized display while folded and nothing else in
 * React Native says it can unfold. Remembering that it once was wide keeps
 * the rail on the cover screen instead of flipping the whole shell to bottom
 * tabs the moment the device closes.
 *
 * Session-scoped on purpose: persisted, a restored backup would carry one
 * device's answer onto another.
 */
interface DeviceFamilyState {
  wasOnceWide: boolean;
  markWide: () => void;
}

export const useDeviceFamilyStore = create<DeviceFamilyState>((set) => ({
  wasOnceWide: false,
  markWide: () => set({ wasOnceWide: true }),
}));
