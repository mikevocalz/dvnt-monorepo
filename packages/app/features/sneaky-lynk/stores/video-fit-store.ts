/**
 * "Show whole picture" choices for the Lynk this viewer is in, shared by the
 * app and web rooms. Changes only this viewer's tiles and lasts for the rest
 * of the Lynk (03-system section 3, "Video fit"). Joining another Lynk starts
 * from cover again. The rules live in `ui/tile-aspect.ts`.
 */

import { create } from "zustand";
import {
  EMPTY_WHOLE_PICTURE,
  showsWholePicture,
  toggleWholePicture,
  type WholePictureState,
} from "../ui/tile-aspect";

interface VideoFitStore extends WholePictureState {
  toggle: (roomId: string, personId: string) => void;
}

export const useVideoFitStore = create<VideoFitStore>((set) => ({
  ...EMPTY_WHOLE_PICTURE,
  toggle: (roomId, personId) =>
    set((state) => toggleWholePicture(state, roomId, personId)),
}));

/** Subscribes to one person's choice, so one toggle re-renders one tile. */
export function useShowsWholePicture(roomId: string, personId: string): boolean {
  return useVideoFitStore((state) => showsWholePicture(state, roomId, personId));
}
