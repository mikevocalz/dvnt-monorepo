import type { LocationData } from "@dvnt/app/components/ui/location-autocomplete-instagram";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type SearchMode = "content" | "location";

/** Mode, chosen location and critical-asset gate on the search screen (`(protected)/search`). The query text stays in the shared search store. */
export interface SearchScreenState {
  searchMode: SearchMode;
  selectedLocation: LocationData | null;
  criticalAssetsReady: boolean;
  activeAssetKey: string | null;
  setSearchMode: Setter<SearchMode>;
  setSelectedLocation: Setter<LocationData | null>;
  setCriticalAssetsReady: Setter<boolean>;
  setActiveAssetKey: Setter<string | null>;
}

export const searchScreenStore = createScopedStore<SearchScreenState>(
  (set) => ({
    searchMode: "content",
    selectedLocation: null,
    criticalAssetsReady: false,
    activeAssetKey: null,
    setSearchMode: fieldSetter(set, "searchMode"),
    setSelectedLocation: fieldSetter(set, "selectedLocation"),
    setCriticalAssetsReady: fieldSetter(set, "criticalAssetsReady"),
    setActiveAssetKey: fieldSetter(set, "activeAssetKey"),
  }),
  "searchScreenStore",
);
