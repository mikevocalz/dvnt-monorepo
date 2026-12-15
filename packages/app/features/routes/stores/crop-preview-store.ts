import type { MediaAsset } from "@dvnt/app/lib/hooks/use-media-picker";
import { CROP_ASPECT_RATIO } from "@dvnt/app/features/crop/crop-utils";
import {
  createInitialEditState,
  editReducer,
  type EditAction,
  type EditState,
} from "@dvnt/app/features/crop/edit-state";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

type MediaDimensions = Map<string, { width: number; height: number }>;

/** Media list, load/export status and active edit state on `crop-preview`. */
export interface CropPreviewState {
  media: MediaAsset[];
  dimensions: MediaDimensions;
  activeIndex: number;
  isProcessing: boolean;
  isLoading: boolean;
  error: string | null;
  editState: EditState;
  baseAspectRatio: number;
  setMedia: Setter<MediaAsset[]>;
  setDimensions: Setter<MediaDimensions>;
  setActiveIndex: Setter<number>;
  setIsProcessing: Setter<boolean>;
  setIsLoading: Setter<boolean>;
  setError: Setter<string | null>;
  editDispatch: (action: EditAction) => void;
  setBaseAspectRatio: Setter<number>;
}

export const cropPreviewStore = createScopedStore<CropPreviewState>(
  (set) => ({
    media: [],
    dimensions: new Map(),
    activeIndex: 0,
    isProcessing: false,
    isLoading: true,
    error: null,
    editState: createInitialEditState("", 1080, 1080),
    baseAspectRatio: CROP_ASPECT_RATIO,
    setMedia: fieldSetter(set, "media"),
    setDimensions: fieldSetter(set, "dimensions"),
    setActiveIndex: fieldSetter(set, "activeIndex"),
    setIsProcessing: fieldSetter(set, "isProcessing"),
    setIsLoading: fieldSetter(set, "isLoading"),
    setError: fieldSetter(set, "error"),
    editDispatch: (action) =>
      set((state) => {
        const next = editReducer(state.editState, action);
        return next === state.editState ? state : { editState: next };
      }),
    setBaseAspectRatio: fieldSetter(set, "baseAspectRatio"),
  }),
  "cropPreviewStore",
);
