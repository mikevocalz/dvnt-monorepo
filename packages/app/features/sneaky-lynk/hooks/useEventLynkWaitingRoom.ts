/** Event readiness is not admission: normal room access/capacity checks still run. */
import { useCallback, useEffect, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { eventLynkApi } from "@dvnt/app/lib/api/event-lynk";
import { getSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { EVENT_LYNK_WAIT_POLL_MS, isEventLynkWaitRefusal } from "@dvnt/app/lib/events/event-lynk";
import { createEventLynkWaitStore, NO_EVENT, type EventLynkWaitState } from "../stores/event-lynk-wait-store";

export interface EventLynkWaitEvent {
  /** A ticketed event held in its Lynk room: the ticket is a seat. */
  ticketIsSeat: boolean;
  startsAt: string | null;
  /** The room belongs to a Sneaky Lynk event (opens in the Hosts view). */
  sneakyLynkEvent: boolean;
}

export type EventWaitingStatus = "checking" | "waiting" | "reconnecting" | "ready" | "stopped";
interface Options {
  roomId: string | undefined;
  enabled: boolean;
  onAdmitted: () => void;
  onRefused?: (message: string) => void;
}

export function useEventLynkWaitingRoom({ roomId, enabled, onAdmitted, onRefused }: Options) {
  // Status and what the server said about the event being waited for. Each
  // call owns its store: two waiting rooms never share a wait.
  const storeRef = useRef<StoreApi<EventLynkWaitState> | null>(null);
  if (storeRef.current === null) storeRef.current = createEventLynkWaitStore();
  const store = storeRef.current;
  const status = useStore(store, (s) => s.status);
  const event = useStore(store, (s) => s.event);
  const current = useRef({ roomId, enabled });
  current.current = { roomId, enabled };
  const callbacks = useRef({ onAdmitted, onRefused });
  callbacks.current = { onAdmitted, onRefused };
  const cancelRef = useRef<() => void>(() => {});
  const retryRef = useRef<() => void>(() => {});
  // Synchronous cancellation closes the response/navigation race, before unmount.
  const cancel = useCallback(() => cancelRef.current(), []);
  const retry = useCallback(() => retryRef.current(), []);

  useEffect(() => {
    if (!enabled || !roomId) return;
    let cancelled = false;
    let pending = false;
    const epoch = getSessionLifecycle().epoch;
    const isCurrent = () => !cancelled && current.current.enabled &&
      current.current.roomId === roomId && getSessionLifecycle().epoch === epoch;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const { setStatus, setEvent } = store.getState();
    const stop = () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    cancelRef.current = () => { stop(); setStatus("stopped"); };
    setStatus("checking");
    const beat = async () => {
      if (!isCurrent() || pending) return;
      if (timer) clearTimeout(timer);
      pending = true;
      try {
        const res = await eventLynkApi.wait(roomId);
        if (!isCurrent()) return;
        if (res.admitted) {
          stop();
          setStatus("ready");
          callbacks.current.onAdmitted();
          return;
        }
        // Before the status change, so the first waiting render already has it.
        const ticketIsSeat = res.sneakyLynkEvent === true && res.ticketed === true;
        const startsAt = typeof res.startsAt === "string" ? res.startsAt : null;
        const sneakyLynkEvent = res.sneakyLynkEvent === true;
        setEvent({ ticketIsSeat, startsAt, sneakyLynkEvent });
        setStatus("waiting");
      } catch (err) {
        if (!isCurrent()) return;
        if (isEventLynkWaitRefusal(err)) {
          stop();
          setStatus("stopped");
          callbacks.current.onRefused?.(err instanceof Error && err.message || "This event's Lynk is no longer available to your account.");
          return;
        }
        setStatus("reconnecting");
      } finally {
        pending = false;
      }
      if (isCurrent()) timer = setTimeout(beat, EVENT_LYNK_WAIT_POLL_MS);
    };
    retryRef.current = () => { if (isCurrent() && !pending) { setStatus("checking"); void beat(); } };
    void beat();
    // Cleared on leaving the wait, not on admission: the "host has started"
    // moment still shows the same event's copy.
    return () => { stop(); setEvent(NO_EVENT); };
  }, [enabled, roomId, store]);
  return { status, cancel, retry, event };
}
