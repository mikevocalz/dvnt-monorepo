import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomComment } from "../api/comments";
import { mergeCommentSnapshot, reconcilePostedComment } from "../api/comment-sync.ts";

/** One `useRoomChat` call's timeline. `key` names the room/identity the
 *  comments belong to; a timeline is never shown under another key. */
export interface RoomChatState {
  key: string;
  comments: RoomComment[];
  loading: boolean;
  error: string | null;
  sendFailure: boolean;
  /** A new subscription for `key`, or none when `key` is empty. */
  open: (key: string) => void;
  sync: (key: string, snapshot: RoomComment[]) => void;
  syncFailed: (error: string) => void;
  /** Shows an unsent comment at the end of `key`'s timeline. */
  addPending: (key: string, pending: RoomComment) => void;
  /** Swaps the pending comment for the saved one, or drops it when unsaved. */
  settlePending: (optimisticId: number, saved: RoomComment | null) => void;
  setSendFailure: (sendFailure: boolean) => void;
  reset: () => void;
}

const initialRoomChatState = { key: "", comments: [] as RoomComment[], loading: false, error: null as string | null, sendFailure: false };

export function createRoomChatStore(): StoreApi<RoomChatState> {
  return createStore<RoomChatState>()((set) => ({
    ...initialRoomChatState,
    open: (key) => set({ sendFailure: false, key, comments: [], loading: !!key, error: null }),
    sync: (key, snapshot) => set((prev) => ({ key, comments: mergeCommentSnapshot(prev.key === key ? prev.comments : [], snapshot), loading: false, error: null })),
    syncFailed: (error) => set({ loading: false, error }),
    addPending: (key, pending) => set((prev) => ({ sendFailure: false, key, comments: [...(prev.key === key ? prev.comments : []), pending], loading: false })),
    settlePending: (optimisticId, saved) => set((prev) => ({
      sendFailure: !saved,
      comments: saved ? reconcilePostedComment(prev.comments, optimisticId, saved) : prev.comments.filter((c) => c.id !== optimisticId),
    })),
    setSendFailure: (sendFailure) => set({ sendFailure }),
    reset: () => set(initialRoomChatState),
  }));
}
