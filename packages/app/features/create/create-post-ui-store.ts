import { create } from "zustand";
import type { NudityReview } from "./nudity-review-policy";

export type PendingNudityReview = NudityReview & { fingerprint: string };

/**
 * Transient, web-only UI state for the Create Post screen. The portable form
 * state lives in `useCreatePostStore`; this holds only ephemeral bits: the tag
 * draft input, the in-flight submit lock, the media and Live Photo handoff
 * pending flags that gate Share, and the nudity review waiting for a choice.
 */
interface CreatePostUIState {
  tagInput: string;
  isSubmitLocked: boolean;
  handoffPending: boolean;
  pendingMedia: boolean;
  nudityReview: PendingNudityReview | null;
  setTagInput: (value: string) => void;
  setIsSubmitLocked: (value: boolean) => void;
  setHandoffPending: (value: boolean) => void;
  setPendingMedia: (value: boolean) => void;
  setNudityReview: (value: PendingNudityReview | null) => void;
  /** Clears the state that belongs to one visit of the screen; the tag draft is kept. */
  resetScreen: () => void;
  reset: () => void;
}

const initialScreenState = {
  isSubmitLocked: false,
  handoffPending: false,
  pendingMedia: false,
  nudityReview: null as PendingNudityReview | null,
};

export const initialCreatePostUIState = { tagInput: "", ...initialScreenState };

export const useCreatePostUIStore = create<CreatePostUIState>((set) => ({
  ...initialCreatePostUIState,
  setTagInput: (tagInput) => set({ tagInput }),
  setIsSubmitLocked: (isSubmitLocked) => set({ isSubmitLocked }),
  setHandoffPending: (handoffPending) => set({ handoffPending }),
  setPendingMedia: (pendingMedia) => set({ pendingMedia }),
  setNudityReview: (nudityReview) => set({ nudityReview }),
  resetScreen: () => set(initialScreenState),
  reset: () => set(initialCreatePostUIState),
}));
