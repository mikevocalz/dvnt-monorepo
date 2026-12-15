"use client";

/**
 * Live Game Night room state for the current member.
 *
 * Fetches once, then keeps in sync with postgres_changes on the tables that
 * drive the state projection (matches, rounds, messages) plus a 20s ping poll
 * so deadlines advance even when nobody else acts.
 */

import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { fetchState, ping } from "./rooms-api";
import type { GameNightState } from "./rooms-api";
import { freshChannel } from "@dvnt/app/lib/supabase/realtime";
import { supabase } from "@dvnt/app/lib/supabase/client";
import {
  createGameStateStore,
  type GameNightStatus,
  type GameStateStore,
} from "./game-state-store";

export type { GameNightStatus } from "./game-state-store";

export interface UseGameNightStateResult {
  state: GameNightState | null;
  status: GameNightStatus;
  error: string | null;
  refresh: () => Promise<void>;
}

const ROOM_NOT_FOUND_MESSAGE = "That room doesn't exist or already ended.";

export function useGameNightState(
  code: string | undefined,
): UseGameNightStateResult {
  const storeRef = useRef<StoreApi<GameStateStore> | null>(null);
  if (storeRef.current === null) storeRef.current = createGameStateStore();
  const store = storeRef.current;
  const state = useStore(store, (s) => s.state);
  const status = useStore(store, (s) => s.status);
  const error = useStore(store, (s) => s.error);
  const { setState, setStatus, setError } = store.getState();

  const codeRef = useRef(code);
  const stateRef = useRef<GameNightState | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Generation counter: overlapping refreshes (initial + realtime + poll +
  // visibility + post-command) must apply newest-first. A slow older response
  // resolving last would otherwise roll the UI back.
  const genRef = useRef(0);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  const refresh = useCallback(async () => {
    if (!code) return;
    const gen = ++genRef.current;
    try {
      const next = await fetchState(code);
      if (codeRef.current !== code || gen !== genRef.current) return; // stale
      stateRef.current = next;
      setState(next);
      setError(null);
      if (next.room.status === "ended" || next.me.member === false) {
        setStatus("not_found");
      } else {
        setStatus("ready");
      }
    } catch (err) {
      if (codeRef.current !== code || gen !== genRef.current) return;
      const msg = err instanceof Error ? err.message : String(err);
      stateRef.current = null;
      setState(null);
      if (msg === ROOM_NOT_FOUND_MESSAGE) {
        setStatus("not_found");
        setError(null);
      } else {
        setStatus("error");
        setError(msg);
      }
    }
  }, [code, setState, setStatus, setError]);

  // Initial fetch + online/offline handling.
  useEffect(() => {
    if (!code) {
      setStatus("idle");
      setState(null);
      setError(null);
      return;
    }

    setStatus((prev) => (prev === "ready" ? "ready" : "loading"));
    void refresh();

    const onlineSupported =
      typeof window !== "undefined" && "onLine" in navigator;
    const handleOnline = () => {
      void refresh();
    };
    if (onlineSupported) {
      window.addEventListener("online", handleOnline);
    }
    return () => {
      if (onlineSupported) {
        window.removeEventListener("online", handleOnline);
      }
    };
  }, [code, refresh, setState, setStatus, setError]);

  // Realtime: refresh on changes to the tables the state projection reads.
  // Messages are deliberately excluded — RoomChat owns its own insert channel
  // and chat traffic would otherwise trigger a full projection RPC per line.
  // Submissions and duel choices stay service-role only (un-revealed picks
  // must never be client-readable); migration
  // 20260930000000_game_night_realtime_submission_touch bumps the parent
  // round row on each insert, which this rounds subscription then picks up.
  // Rounds are match-scoped — the table has match_id, not room_id.
  const matchId = state?.match?.id ?? null;
  useEffect(() => {
    if (!code || status !== "ready") return;
    const roomId = stateRef.current?.room.id;
    if (!roomId) return;

    const scheduleRefresh = () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      debounceRef.current = setTimeout(() => {
        void refresh();
      }, 300);
    };

    let channel = freshChannel(`game-night-state:${code}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_night_players",
          filter: `room_id=eq.${roomId}`,
        },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_night_rooms",
          filter: `id=eq.${roomId}`,
        },
        scheduleRefresh,
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_night_matches",
          filter: `room_id=eq.${roomId}`,
        },
        scheduleRefresh,
      );

    // game_night_rounds has no room_id column — the old room_id filter could
    // never match, which silently killed mid-round realtime. Scope to the
    // live match instead; before a match exists there are no rounds worth
    // hearing about anyway (and an unfiltered binding would fire globally).
    if (matchId != null) {
      channel = channel.on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "game_night_rounds",
          filter: `match_id=eq.${matchId}`,
        },
        scheduleRefresh,
      );
    }
    channel.subscribe();

    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      void supabase.removeChannel(channel);
    };
  }, [code, status, refresh, matchId]);

  // Poll: ping advances deadlines, then refresh the projection.
  useEffect(() => {
    if (!code || status !== "ready") return;

    const tick = () => {
      if (typeof navigator !== "undefined" && navigator.onLine === false) return;
      // ping drives deadline advancement server-side; refreshing before it
      // resolves can read the pre-advance projection.
      void ping(code)
        .catch(() => {
          // ping is best-effort; the refresh below surfaces real errors.
        })
        .then(() => void refresh());
    };

    const id = window.setInterval(tick, 20_000);
    return () => window.clearInterval(id);
  }, [code, status, refresh]);

  return { state, status, error, refresh };
}
