import type { LocationData } from "@dvnt/app/components/ui/location-autocomplete-instagram";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Query and pick on the location picker dev preview (`(public)/dev/location-picker`). */
export interface LocationPickerPreviewState {
  value: string;
  selected: LocationData | null;
  setValue: Setter<string>;
  setSelected: Setter<LocationData | null>;
}

export const locationPickerPreviewStore = createScopedStore<LocationPickerPreviewState>(
  (set) => ({
    value: "",
    selected: null,
    setValue: fieldSetter(set, "value"),
    setSelected: fieldSetter(set, "selected"),
  }),
  "locationPickerPreviewStore",
);
