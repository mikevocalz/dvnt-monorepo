import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "@dvnt/app/lib/supabase/client";
import type { SneakyUser } from "../types";
import { broadcastSenderId } from "../api/comment-anonymity";
import { createRoomReactionsStore, type RoomReactionsState } from "../stores/room-reactions-store";

const REACTION_TTL_MS = 2400;

interface ReactionBroadcastPayload {
  id: string;
  roomId: string;
  userId: string;
  senderLabel: string;
  emoji: string;
  createdAt: string;
}

export interface RoomReaction extends ReactionBroadcastPayload {
  isOwn: boolean;
}

/**
 * Concurrent reactions the RN/DOM overlay can carry. Each one is an animated
 * view (native) or a keyframed span (web), so this stays deliberately small.
 * The GPU overlay raises it — see `GPU_REACTION_CAP`.
 */
const FALLBACK_REACTION_CAP = 6;

/** One instance in a pre-allocated ring buffer, so the cap can be real. */
export const GPU_REACTION_CAP = 50;

interface UseRoomReactionsOptions {
  roomId: string;
  currentUser: SneakyUser;
  /**
   * Max concurrent reactions. Pass `GPU_REACTION_CAP` once the GPU overlay
   * reports it is carrying them; leave unset for the RN/DOM path.
   */
  cap?: number;
}

export function useRoomReactions({
  roomId,
  currentUser,
  cap = FALLBACK_REACTION_CAP,
}: UseRoomReactionsOptions) {
  const storeRef = useRef<StoreApi<RoomReactionsState> | null>(null);
  if (storeRef.current === null) storeRef.current = createRoomReactionsStore();
  const store = storeRef.current;
  const reactions = useStore(store, (s) => s.reactions);
  const channelRef = useRef<RealtimeChannel | null>(null);
  const timersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});

  const removeReaction = useCallback((id: string) => {
    store.getState().remove(id);

    if (timersRef.current[id]) {
      clearTimeout(timersRef.current[id]);
      delete timersRef.current[id];
    }
  }, [store]);

  const enqueueReaction = useCallback(
    (reaction: RoomReaction) => {
      store.getState().enqueue(reaction, cap);

      if (timersRef.current[reaction.id]) {
        clearTimeout(timersRef.current[reaction.id]);
      }

      timersRef.current[reaction.id] = setTimeout(() => {
        removeReaction(reaction.id);
      }, REACTION_TTL_MS);
    },
    [removeReaction, cap, store],
  );

  // Reaction broadcasts reach the whole channel. An anonymous member sends a
  // per-session token, never their auth id.
  const sessionTokenRef = useRef(Math.random().toString(36).slice(2, 12));
  const senderId = broadcastSenderId(currentUser, sessionTokenRef.current);

  const ensureChannel = useCallback(() => {
    if (!roomId || !currentUser.id) return null;
    if (channelRef.current) return channelRef.current;
    const channel = supabase.channel(`sneaky-room-reactions:${roomId}`);
    channel
      .on("broadcast", { event: "reaction" }, (payload) => {
        const reaction = payload.payload as ReactionBroadcastPayload;
        if (!reaction?.id || reaction.userId === senderId) return;
        enqueueReaction({ ...reaction, isOwn: false });
      })
      .subscribe();

    channelRef.current = channel;
    return channel;
  }, [roomId, currentUser.id, senderId, enqueueReaction]);

  useEffect(() => {
    const channel = ensureChannel();
    if (!channel) return;

    return () => {
      Object.values(timersRef.current).forEach((timer) => clearTimeout(timer));
      timersRef.current = {};

      if (channelRef.current) {
        supabase.removeChannel(channelRef.current);
        channelRef.current = null;
      }
    };
  }, [ensureChannel]);

  const sendReaction = useCallback(
    async (emoji: string) => {
      if (!emoji || !roomId || !currentUser.id) return;

      const payload: ReactionBroadcastPayload = {
        id: `${senderId}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        roomId,
        userId: senderId,
        senderLabel:
          (currentUser.isAnonymous ? currentUser.anonLabel || "Anonymous" : null) ||
          currentUser.anonLabel ||
          currentUser.displayName ||
          currentUser.username ||
          "You",
        emoji,
        createdAt: new Date().toISOString(),
      };

      enqueueReaction({ ...payload, isOwn: true });

      const channel = ensureChannel();
      if (!channel) return;

      await channel.send({
        type: "broadcast",
        event: "reaction",
        payload,
      });
    },
    [currentUser, senderId, roomId, enqueueReaction, ensureChannel],
  );

  return {
    reactions,
    sendReaction,
  };
}
