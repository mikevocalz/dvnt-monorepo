"use client";

/**
 * IncomingCallOverlay (web) — global listener for incoming call signals.
 *
 * Web port of the native `incoming-call-overlay.tsx`: subscribes to the same
 * Supabase Realtime channel via `callSignalsApi.subscribeToIncomingCalls`, and
 * shows a full-screen ringing UI while the tab is foregrounded. There is no
 * watch bridge on web. Push-while-backgrounded is a separate, not-yet-built
 * service-worker path — this covers the foreground/in-tab case.
 */

import { useCallback, useEffect, useRef } from "react";
import { create } from "zustand";
import { createPortal } from "react-dom";
import { useRouter } from "solito/navigation";
import { Phone, PhoneOff, Video } from "lucide-react";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { color } from "@dvnt/app/lib/theme";
import { callSignalsApi, type CallSignal } from "@dvnt/app/lib/api/call-signals";
import { useWatchSessionStore } from "@dvnt/app/features/watch/watch-session-store";
import { useVideoRoomStore } from "@dvnt/app/features/video";
import {
  EMPTY_INCOMING_CALL,
  reduceIncomingCall,
  type IncomingCallEvent,
  type IncomingCallState,
} from "@dvnt/app/features/call/incoming-call-lifecycle";
import { useWebRingtone } from "./ui/use-web-ringtone";

/**
 * Ringing state, in a store rather than `useState` — the same shape the native
 * overlay keeps. It is read from realtime callbacks and timers that outlive a
 * render, so `getState()` has to be able to answer "is THIS still the call on
 * screen?" without a stale closure, and the answer must survive this component
 * re-mounting under a route change mid-ring.
 */
const useIncomingCallState = create<
  IncomingCallState & { dispatch: (event: IncomingCallEvent) => void }
>((set) => ({
  ...EMPTY_INCOMING_CALL,
  dispatch: (event) => set((state) => reduceIncomingCall(state, event)),
}));

const RING_TIMEOUT_MS = 30000;

export function IncomingCallOverlay() {
  const router = useRouter();
  const user = useAuthStore((s) => s.user);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const incomingCall = useIncomingCallState((s) => s.call) as CallSignal | null;
  const dispatch = useIncomingCallState((s) => s.dispatch);
  // Account generation, the same guard native uses: a ring that arrived for the
  // account you just switched away from is not yours to answer.
  const accountGen = useWatchSessionStore((s) => s.accountGen);
  // The call state machine every call screen writes to. Reading it here is what
  // stops a second ring from covering the call you are on — and, more
  // importantly, what takes the overlay down the moment a call starts or ends,
  // whichever surface ended it.
  const callPhase = useVideoRoomStore((s) => s.callPhase);
  // Destructured: the hook returns a fresh object each render, so depending
  // on it would restart the ring on every render. start/stop are stable.
  const { start: startRing, stop: stopRing } = useWebRingtone();

  // Ring for as long as there is a call to answer, and only that long. Tied to
  // `incomingCall` rather than started/stopped in the handlers so that every
  // way a call can end — accepted, declined, the 30s timeout, the caller
  // hanging up, this component unmounting — stops the tone without each path
  // having to remember to.
  useEffect(() => {
    if (!incomingCall) return;
    let cancelled = false;
    const previousTitle = typeof document !== "undefined" ? document.title : "";

    void startRing().then((audible) => {
      if (cancelled || audible || typeof document === "undefined") return;
      // The browser refused audio because this tab has had no user gesture.
      // Say so in the one channel that is always allowed, rather than leaving
      // the callee with a silent overlay they may not be looking at.
      document.title = "Incoming call — DVNT";
    });

    return () => {
      cancelled = true;
      stopRing();
      if (typeof document !== "undefined" && previousTitle) {
        document.title = previousTitle;
      }
    };
  }, [incomingCall, startRing, stopRing]);

  // Lock the page behind the overlay while it is up. Without this the feed
  // still scrolls under a modal dialog, and on a phone that scroll is exactly
  // what a caller reaches for when the actions look out of reach.
  useEffect(() => {
    if (!incomingCall || typeof document === "undefined") return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [incomingCall]);

  useEffect(() => {
    if (!isAuthenticated || !user?.id) return;
    const userId = user.id;

    const timers = new Set<ReturnType<typeof setTimeout>>();

    const unsubscribe = callSignalsApi.subscribeToIncomingCalls(
      userId,
      (signal) => {
        dispatch({
          type: "ring",
          signal,
          viewerId: userId,
          accountGen: useWatchSessionStore.getState().accountGen,
          callPhase: useVideoRoomStore.getState().callPhase,
        });
        const timer = setTimeout(() => {
          timers.delete(timer);
          dispatch({ type: "timeout", id: signal.id });
        }, RING_TIMEOUT_MS);
        timers.add(timer);
      },
      // The caller hanging up is an UPDATE to status, not an INSERT. Web had no
      // UPDATE handling at all — both native consumers keep their own channel
      // for it — so a cancelled call kept ringing here for the full 30 seconds
      // no matter what the caller did.
      (signal) => dispatch({ type: "signal_ended", id: signal.id }),
    );

    return () => {
      unsubscribe();
      // Ring timers outlived the effect and could clear a LATER call's UI.
      for (const timer of timers) clearTimeout(timer);
    };
  }, [isAuthenticated, user?.id, dispatch]);

  // THE property this surface lives or dies on: the overlay comes down when the
  // call does. Rather than trusting each handler to remember, every phase the
  // call machine reaches — answered in this tab, answered on the phone, hung
  // up, failed — is pushed through the same reducer, which clears the ring for
  // anything that is not "idle". A stuck ring is worse than no overlay.
  useEffect(() => {
    dispatch({ type: "call_phase", callPhase });
  }, [callPhase, dispatch]);

  // Switching account mid-ring drops it: it was never this account's call.
  useEffect(() => {
    dispatch({
      type: "account_changed",
      viewerId: user?.id ?? null,
      accountGen,
    });
  }, [user?.id, accountGen, dispatch]);

  const handleAccept = useCallback(
    async (audioOnly = false) => {
      if (!incomingCall) return;
      const roomId = incomingCall.room_id;
      try {
        await callSignalsApi.updateSignalStatus(incomingCall.id, "accepted");
      } catch {}
      dispatch({ type: "answered" });
      // Carry the call type into the room. Previously this always dropped it,
      // so `call.web.tsx` fell back to its `video` default — an audio call was
      // answered with the camera on, and there was no way to answer a video
      // call audio-only (Whereby "join with cam off"). Audio when the call is
      // audio OR the receiver chose audio-only; video otherwise.
      const asAudio = audioOnly || incomingCall.call_type === "audio";
      // isGroup rides along so the room treats a member's declined/missed as
      // non-terminal and shows the participant grid, same as native.
      const query = [
        asAudio ? "callType=audio" : "",
        incomingCall.is_group ? "isGroup=true" : "",
      ]
        .filter(Boolean)
        .join("&");
      router.push(`/feed/call/${roomId}${query ? `?${query}` : ""}`);
    },
    [incomingCall, router, dispatch],
  );

  const handleDecline = useCallback(async () => {
    if (!incomingCall) return;
    try {
      await callSignalsApi.updateSignalStatus(incomingCall.id, "declined");
    } catch {}
    dispatch({ type: "declined" });
  }, [incomingCall, dispatch]);

  if (!incomingCall || typeof document === "undefined") return null;

  const callerName = incomingCall.caller_username || "Unknown";
  const callerInitial = callerName.charAt(0).toUpperCase();
  const callTypeLabel = incomingCall.is_group
    ? "Group Call"
    : incomingCall.call_type === "audio"
      ? "Audio Call"
      : "Video Call";

  return createPortal(
    <div
      className="fixed inset-x-0 top-0 z-[3000] flex h-[100dvh] flex-col items-center justify-between overflow-y-auto px-6"
      style={{
        backgroundColor: "rgba(6,7,13,0.95)",
        // `inset-0` sized this against the LARGE viewport (toolbars retracted),
        // so on a phone the accept/decline row rendered underneath the browser's
        // bottom toolbar — you had to scroll the page to reach it. `100dvh` is
        // the *visible* viewport, and the safe-area insets keep the actions off
        // the home indicator in standalone/PWA mode.
        paddingTop: "max(3rem, calc(env(safe-area-inset-top) + 1.5rem))",
        paddingBottom: "max(2.5rem, calc(env(safe-area-inset-bottom) + 1.5rem))",
      }}
      role="dialog"
      aria-modal="true"
      aria-label={`Incoming call from ${callerName}`}
    >
      <div className="flex flex-col items-center gap-3">
        {incomingCall.caller_avatar ? (
          <img
            src={incomingCall.caller_avatar}
            alt={callerName}
            className="h-24 w-24 rounded-2xl object-cover"
          />
        ) : (
          <div
            className="flex h-24 w-24 items-center justify-center rounded-2xl text-4xl"
            style={{ backgroundColor: color.cyan, color: color.text, fontFamily: "SpaceGrotesk-Bold" }}
          >
            {callerInitial}
          </div>
        )}
        <p
          className="text-3xl"
          style={{ color: color.text, fontFamily: "SpaceGrotesk-Bold" }}
        >
          {callerName}
        </p>
        <p
          className="text-base"
          style={{ color: color.textDim, fontFamily: "Inter-Regular" }}
        >
          {callTypeLabel}
        </p>
      </div>

      <div className="flex items-center gap-10 sm:gap-16">
        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={handleDecline}
            aria-label="Decline"
            className="flex h-16 w-16 items-center justify-center rounded-full transition-opacity hover:opacity-90"
            style={{ backgroundColor: "#FF3B30" }}
          >
            <PhoneOff size={28} color={color.text} />
          </button>
          <span
            className="text-xs"
            style={{ color: color.textDim, fontFamily: "Inter-SemiBold" }}
          >
            Decline
          </span>
        </div>

        {/* Answer audio-only — offered only for a video call, since an audio
            call is already audio. Lets the receiver pick up without the camera
            (Whereby's "join with cam off"), which the design demands as a
            first-class option, not a toggle found after connecting. */}
        {incomingCall.call_type !== "audio" && !incomingCall.is_group ? (
          <div className="flex flex-col items-center gap-2">
            <button
              type="button"
              onClick={() => handleAccept(true)}
              aria-label="Answer audio-only"
              className="flex h-16 w-16 items-center justify-center rounded-full transition-opacity hover:opacity-90"
              style={{ backgroundColor: "#1b1f2b" }}
            >
              <Phone size={28} color={color.text} />
            </button>
            <span
              className="text-xs"
              style={{ color: color.textDim, fontFamily: "Inter-SemiBold" }}
            >
              Audio only
            </span>
          </div>
        ) : null}

        <div className="flex flex-col items-center gap-2">
          <button
            type="button"
            onClick={() => handleAccept(false)}
            aria-label="Accept"
            className="flex h-16 w-16 items-center justify-center rounded-full transition-opacity hover:opacity-90"
            style={{ backgroundColor: "#34C759" }}
          >
            {incomingCall.call_type === "audio" ? (
              <Phone size={28} color={color.text} />
            ) : (
              <Video size={28} color={color.text} />
            )}
          </button>
          <span
            className="text-xs"
            style={{ color: color.textDim, fontFamily: "Inter-SemiBold" }}
          >
            Accept
          </span>
        </div>
      </div>
    </div>,
    document.body,
  );
}
