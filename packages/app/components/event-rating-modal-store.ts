import { createStore } from "zustand";

/** Draft rating for one open EventRatingModal. */
export interface EventRatingDraftState {
  rating: number;
  comment: string;
  isSubmitting: boolean;
  setRating: (rating: number) => void;
  setComment: (comment: string) => void;
}

export const createEventRatingDraftStore = () =>
  createStore<EventRatingDraftState>()((set) => ({
    rating: 0,
    comment: "",
    isSubmitting: false,
    setRating: (rating) => set({ rating }),
    setComment: (comment) => set({ comment }),
  }));
