import { createStore } from "zustand/vanilla";

export type GraphicsTier = "webgpu" | "skia" | "gradient";

export interface CapabilityTier {
  tier: GraphicsTier;
  reduceMotion: boolean;
  /** True once the async probes have resolved. */
  ready: boolean;
}

export interface CapabilityTierState {
  capability: CapabilityTier;
  setCapability: (v: CapabilityTier) => void;
  setReduceMotion: (v: boolean) => void;
}

/**
 * One store per useCapabilityTier call. Each caller starts unresolved and runs
 * its own probe and reduce-motion subscription, as it did with local state.
 */
export function createCapabilityTierStore(initial: CapabilityTier) {
  return createStore<CapabilityTierState>((set) => ({
    capability: initial,
    setCapability: (v) => set({ capability: v }),
    setReduceMotion: (v) =>
      set((s) => ({ capability: { ...s.capability, reduceMotion: v } })),
  }));
}
