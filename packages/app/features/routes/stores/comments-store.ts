import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export type ReplyTarget = {
  structuralParentId: string;
  replyToCommentId: string;
  username: string;
};

/** Composer on the post comments screen (`(protected)/comments/[postId]`). */
export interface CommentsState {
  commentText: string;
  replyTarget: ReplyTarget | null;
  cursorPos: number;
  setCommentText: Setter<string>;
  setReplyTarget: Setter<ReplyTarget | null>;
  setCursorPos: Setter<number>;
}

export const commentsStore = createScopedStore<CommentsState>(
  (set) => ({
    commentText: "",
    replyTarget: null,
    cursorPos: 0,
    setCommentText: fieldSetter(set, "commentText"),
    setReplyTarget: fieldSetter(set, "replyTarget"),
    setCursorPos: fieldSetter(set, "cursorPos"),
  }),
  "commentsStore",
);
