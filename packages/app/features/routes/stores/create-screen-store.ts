import type { TagCandidate } from "@dvnt/app/features/tags";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Tag sheet and submit lock on the create-post tab (`(tabs)/create`). */
export interface CreateScreenState {
  tagInput: string;
  showTagSheet: boolean;
  selectedTagUsers: TagCandidate[];
  isSubmitLocked: boolean;
  setTagInput: Setter<string>;
  setShowTagSheet: Setter<boolean>;
  setSelectedTagUsers: Setter<TagCandidate[]>;
  setIsSubmitLocked: Setter<boolean>;
}

export const createScreenStore = createScopedStore<CreateScreenState>(
  (set) => ({
    tagInput: "",
    showTagSheet: false,
    selectedTagUsers: [],
    isSubmitLocked: false,
    setTagInput: fieldSetter(set, "tagInput"),
    setShowTagSheet: fieldSetter(set, "showTagSheet"),
    setSelectedTagUsers: fieldSetter(set, "selectedTagUsers"),
    setIsSubmitLocked: fieldSetter(set, "isSubmitLocked"),
  }),
  "createScreenStore",
);
