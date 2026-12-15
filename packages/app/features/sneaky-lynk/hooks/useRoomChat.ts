import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { SneakyUser } from "../types";
import { postRoomComment, subscribeToRoomComments, type Mention, type RoomComment } from "../api/comments";
import { createRoomChatStore, type RoomChatState } from "../stores/room-chat-store";

/** Room chat starts only after admission; each identity owns its own timeline. */
export function useRoomChat({ roomId, currentUser, enabled = true }: {
  roomId: string;
  currentUser: SneakyUser;
  enabled?: boolean;
}) {
  const key = enabled && roomId && currentUser.id ? JSON.stringify([roomId, currentUser.id]) : "";
  const storeRef = useRef<StoreApi<RoomChatState> | null>(null);
  if (storeRef.current === null) storeRef.current = createRoomChatStore();
  const store = storeRef.current;
  const stateKey = useStore(store, (s) => s.key);
  const comments = useStore(store, (s) => s.comments);
  const loading = useStore(store, (s) => s.loading);
  const error = useStore(store, (s) => s.error);
  const sendFailure = useStore(store, (s) => s.sendFailure);
  const generation = useRef(0);
  const owner = useRef(key);
  owner.current = key;
  const sequence = useRef(0);
  const userRef = useRef(currentUser);
  userRef.current = currentUser;

  useEffect(() => {
    const epoch = ++generation.current;
    const { open, sync, syncFailed } = store.getState();
    open(key);
    if (!key) return;
    const unsubscribe = subscribeToRoomComments(roomId, () => {}, {
      onSync: (snapshot) => {
        if (generation.current !== epoch || owner.current !== key) return;
        sync(key, snapshot);
      },
      onError: () => {
        if (generation.current !== epoch || owner.current !== key) return;
        syncFailed("Chat couldn't reconnect. We'll keep trying.");
      },
    });
    return () => { ++generation.current; unsubscribe(); };
  }, [key, roomId, store]);

  const send = useCallback(async (body: string, reply?: { parentId?: number | null; rootId?: number | null; depth?: number; mentions?: Mention[] }): Promise<boolean> => {
    const trimmed = body.trim();
    if (!key || owner.current !== key || !trimmed) return false;
    const epoch = generation.current;
    const author = userRef.current;
    const optimisticId = -(++sequence.current);
    const pending: RoomComment = {
      id: optimisticId, roomId, authorId: author.id, body: trimmed,
      parentId: reply?.parentId ?? null, rootId: reply?.rootId ?? null, depth: reply?.depth ?? 0,
      mentions: reply?.mentions ?? [], createdAt: new Date().toISOString(),
      author: { ...author, avatar: author.isAnonymous ? "" : author.avatar }, isOptimistic: true,
    };
    store.getState().addPending(key, pending);
    let saved: RoomComment | null = null;
    try {
      saved = await postRoomComment({ roomId, authorId: author.id, body: trimmed, ...reply, author: pending.author });
    } catch { /* Preserve the draft and show a retryable failure below. */ }
    if (generation.current !== epoch || owner.current !== key) return false;
    store.getState().settlePending(optimisticId, saved);
    return !!saved;
  }, [key, roomId, store]);

  const visible = stateKey === key;
  return { comments: visible ? comments : [], loading: !!key && (!visible || loading), error: visible ? (sendFailure ? "Message wasn't sent. Please try again." : error) : null, send };
}
