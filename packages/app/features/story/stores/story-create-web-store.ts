import { create } from "zustand";
import type { TaggedUser } from "@dvnt/app/features/stories";

interface StoryCreateWebState {
  cameraOpen: boolean;
  tagOpen: boolean;
  cameraError: string | null;
  cameraBusy: boolean;
  tagTerm: string;
  tagResults: TaggedUser[];
  tagSearching: boolean;
  setCameraOpen: (v: boolean) => void;
  setTagOpen: (v: boolean) => void;
  setCameraError: (v: string | null) => void;
  setCameraBusy: (v: boolean) => void;
  setTagTerm: (v: string) => void;
  setTagResults: (v: TaggedUser[]) => void;
  setTagSearching: (v: boolean) => void;
  resetCamera: () => void;
  resetTagSearch: () => void;
  reset: () => void;
}

const initialCameraState = {
  cameraError: null as string | null,
  cameraBusy: false,
};

const initialTagSearchState = {
  tagTerm: "",
  tagResults: [] as TaggedUser[],
  tagSearching: false,
};

const initialStoryCreateWebState = {
  cameraOpen: false,
  tagOpen: false,
  ...initialCameraState,
  ...initialTagSearchState,
};

/** Overlay state for the web story-create screen and its camera / tag-people dialogs. */
export const useStoryCreateWebStore = create<StoryCreateWebState>((set) => ({
  ...initialStoryCreateWebState,
  setCameraOpen: (v) => set({ cameraOpen: v }),
  setTagOpen: (v) => set({ tagOpen: v }),
  setCameraError: (v) => set({ cameraError: v }),
  setCameraBusy: (v) => set({ cameraBusy: v }),
  setTagTerm: (v) => set({ tagTerm: v }),
  setTagResults: (v) => set({ tagResults: v }),
  setTagSearching: (v) => set({ tagSearching: v }),
  resetCamera: () => set(initialCameraState),
  resetTagSearch: () => set(initialTagSearchState),
  reset: () => set(initialStoryCreateWebState),
}));
