import type { LocationData } from "@dvnt/app/components/ui/location-autocomplete-instagram";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Edit form and media rotation state on the edit post screen (`edit-post/[id]`). */
export interface EditPostState {
  caption: string;
  originalCaption: string;
  location: LocationData | null;
  originalLocation: LocationData | null;
  isNSFW: boolean;
  originalIsNSFW: boolean;
  mediaIndex: number;
  rotations: Record<number, number>;
  isRotating: boolean;
  setCaption: Setter<string>;
  setOriginalCaption: Setter<string>;
  setLocation: Setter<LocationData | null>;
  setOriginalLocation: Setter<LocationData | null>;
  setIsNSFW: Setter<boolean>;
  setOriginalIsNSFW: Setter<boolean>;
  setMediaIndex: Setter<number>;
  setRotations: Setter<Record<number, number>>;
  setIsRotating: Setter<boolean>;
}

export const editPostStore = createScopedStore<EditPostState>(
  (set) => ({
    caption: "",
    originalCaption: "",
    location: null,
    originalLocation: null,
    isNSFW: false,
    originalIsNSFW: false,
    mediaIndex: 0,
    rotations: {},
    isRotating: false,
    setCaption: fieldSetter(set, "caption"),
    setOriginalCaption: fieldSetter(set, "originalCaption"),
    setLocation: fieldSetter(set, "location"),
    setOriginalLocation: fieldSetter(set, "originalLocation"),
    setIsNSFW: fieldSetter(set, "isNSFW"),
    setOriginalIsNSFW: fieldSetter(set, "originalIsNSFW"),
    setMediaIndex: fieldSetter(set, "mediaIndex"),
    setRotations: fieldSetter(set, "rotations"),
    setIsRotating: fieldSetter(set, "isRotating"),
  }),
  "editPostStore",
);
