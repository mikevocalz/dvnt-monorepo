import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Tier choice and guest checkout sheet on the public event screen (`(public)/events/[id]`), one instance per mounted event. */
export interface PublicEventState {
  selectedTierId: string | null;
  guestSheetOpen: boolean;
  setSelectedTierId: Setter<string | null>;
  setGuestSheetOpen: Setter<boolean>;
}

export const publicEventStore = createScopedStore<PublicEventState>(
  (set) => ({
    selectedTierId: null,
    guestSheetOpen: false,
    setSelectedTierId: fieldSetter(set, "selectedTierId"),
    setGuestSheetOpen: fieldSetter(set, "guestSheetOpen"),
  }),
  "publicEventStore",
);
