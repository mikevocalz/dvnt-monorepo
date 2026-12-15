import type { NormalizedLocation } from "@dvnt/app/lib/types/location";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Resolved place on the location screen (`(protected)/location/[placeId]`), one instance per mounted place. */
export interface LocationState {
  location: NormalizedLocation | null;
  setLocation: Setter<NormalizedLocation | null>;
}

export const locationStore = createScopedStore<LocationState>(
  (set) => ({
    location: null,
    setLocation: fieldSetter(set, "location"),
  }),
  "locationStore",
);
