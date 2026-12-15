import type { ReplyTarget } from "./comments-store";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

/** Composer on the comment replies screen (`(protected)/comments/replies/[commentId]`). */
export interface CommentRepliesState {
  replyText: string;
  replyTarget: ReplyTarget | null;
  cursorPos: number;
  setReplyText: Setter<string>;
  setReplyTarget: Setter<ReplyTarget | null>;
  setCursorPos: Setter<number>;
}

export const commentRepliesStore = createScopedStore<CommentRepliesState>(
  (set) => ({
    replyText: "",
    replyTarget: null,
    cursorPos: 0,
    setReplyText: fieldSetter(set, "replyText"),
    setReplyTarget: fieldSetter(set, "replyTarget"),
    setCursorPos: fieldSetter(set, "cursorPos"),
  }),
  "commentRepliesStore",
);
