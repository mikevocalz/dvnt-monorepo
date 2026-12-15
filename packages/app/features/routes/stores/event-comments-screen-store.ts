import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Composer draft, submit flag and caret position on the event comments screen (`events/[id]/comments`). */
export interface EventCommentsScreenState {
  commentText: string;
  isSubmitting: boolean;
  cursorPos: number;
  setCommentText: Setter<string>;
  setIsSubmitting: Setter<boolean>;
  setCursorPos: Setter<number>;
}

export const eventCommentsScreenStore =
  createScopedStore<EventCommentsScreenState>(
    (set) => ({
      commentText: "",
      isSubmitting: false,
      cursorPos: 0,
      setCommentText: fieldSetter(set, "commentText"),
      setIsSubmitting: fieldSetter(set, "isSubmitting"),
      setCursorPos: fieldSetter(set, "cursorPos"),
    }),
    "eventCommentsScreenStore",
  );
