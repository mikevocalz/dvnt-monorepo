import type { LynkState } from "@dvnt/app/lib/lynk/lynkState";
import type { ClassifiedError } from "../../errors";

/** Public copy only. Never surface raw relay, authorization, or backend errors. */
export function webJoinFeedback(error: ClassifiedError | null) {
  if (!error) return {
    title: "Couldn't join this Lynk",
    body: "Check your connection and try again. Your camera, microphone and identity choices are kept.",
    retry: true,
  };
  // On the web this reason means the open page predates the room's media.
  if (error.reason === "on_web") return {
    title: "Reload to join",
    body: "This Lynk needs the latest version of DVNT on the web. Reload the page to join.",
    retry: false,
  };
  return {
    title: error.title,
    // Automatic attempts require a separate opt-in and never reserve a seat.
    body: error.reason === "room_full"
      ? "Every seat is taken right now. Try again, or turn on automatic tries while you keep this page open."
      : error.body,
    retry: error.reason === "unknown" || error.reason === "room_full" || error.reason === "rate_limited",
  };
}

type SessionPhase = "idle" | "connecting" | "connected" | "degraded" | "reconnecting" | "disconnected";

const feedback = {
  connected: { label: "Connected", tone: "ready" },
  connecting: { label: "Connecting", tone: "pending" },
  reconnecting: { label: "Reconnecting", tone: "pending" },
  degraded: { label: "Weak connection", tone: "pending" },
  disconnected: { label: "Disconnected", tone: "failed", detail: "Rejoin this Lynk to restore audio and video. You can also retry audio and video, or try another network." },
} as const;
export type ConnectionFeedback = (typeof feedback)[keyof typeof feedback];

/** A single header status, with terminal transport facts taking precedence. */
export function webConnectionFeedback(state: LynkState, sessionPhase: SessionPhase = "idle", stalled = false): ConnectionFeedback {
  if (stalled && (state === "connecting" || state === "reconnecting" || state === "requesting-token")) return feedback.disconnected;
  if (state === "error" || state === "ended" || sessionPhase === "disconnected") return feedback.disconnected;
  if (state === "reconnecting" || sessionPhase === "reconnecting") return feedback.reconnecting;
  if (sessionPhase === "degraded") return feedback.degraded;
  return state === "live" ? feedback.connected : feedback.connecting;
}
