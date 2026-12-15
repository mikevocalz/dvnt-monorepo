import { createStore, type StoreApi } from "zustand/vanilla";
import type { RoomComment } from "../api/comments";
import { mergeCommentSnapshot, reconcilePostedComment } from "../api/comment-sync.ts";

/** A timeline and the room/identity `key` it belongs to. A timeline is never
 *  shown under another key. */
export interface RoomChatTimeline {
  key: string;
  comments: RoomComment[];
  loading: boolean;
  error: string | null;
}

/** One `useRoomChat` call's timeline and send state. Every update replaces the
 *  timeline object, so readers re-render on each delivery. */
export interface RoomChatState {
  timeline: RoomChatTimeline;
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

const emptyTimeline = (): RoomChatTimeline => ({ key: "", comments: [], loading: false, error: null });

export function createRoomChatStore(): StoreApi<RoomChatState> {
  return createStore<RoomChatState>()((set) => ({
    timeline: emptyTimeline(),
    sendFailure: false,
    open: (key) => set({ sendFailure: false, timeline: { key, comments: [], loading: !!key, error: null } }),
    sync: (key, snapshot) => set(({ timeline: prev }) => ({
      timeline: { key, comments: mergeCommentSnapshot(prev.key === key ? prev.comments : [], snapshot), loading: false, error: null },
    })),
    syncFailed: (error) => set(({ timeline: prev }) => ({ timeline: { ...prev, loading: false, error } })),
    addPending: (key, pending) => set(({ timeline: prev }) => ({
      sendFailure: false,
      timeline: { ...prev, key, comments: [...(prev.key === key ? prev.comments : []), pending], loading: false },
    })),
    settlePending: (optimisticId, saved) => set(({ timeline: prev }) => ({
      sendFailure: !saved,
      timeline: {
        ...prev,
        comments: saved ? reconcilePostedComment(prev.comments, optimisticId, saved) : prev.comments.filter((c) => c.id !== optimisticId),
      },
    })),
    setSendFailure: (sendFailure) => set({ sendFailure }),
    reset: () => set({ timeline: emptyTimeline(), sendFailure: false }),
  }));
}
