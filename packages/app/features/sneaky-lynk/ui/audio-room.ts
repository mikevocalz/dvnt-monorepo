/**
 * Audio-only Lynk preview: the pure decisions behind `AudioRoomView`.
 *
 * Kept free of React and the DOM so `node --test` can check the gate, the
 * order on stage and the dock mapping without a browser.
 */

/** Only server-confirmed audio rooms omit the camera and use a moderated stage. */
export function shouldUseAudioRoomView(serverHasVideo: boolean | undefined): boolean {
  return serverHasVideo === false;
}

/** RTC admission is shared with video; audio participation alone never grants a mic. */
export function isAudioRoomSpeaker(role: string | null | undefined): boolean {
  return role === "host" || role === "co-host" || role === "speaker";
}

type StageRoleFields = { isHost: boolean; isCoHost: boolean };

/**
 * Host first, then co-host, then everyone else, each group in arrival order.
 * Sorting by role only (never by who is talking) keeps a tile in place while
 * speakers change.
 */
export function orderOnStage<T extends StageRoleFields>(tiles: readonly T[]): T[] {
  const rank = (t: StageRoleFields) => (t.isHost ? 0 : t.isCoHost ? 1 : 2);
  return tiles
    .map((tile, index) => ({ tile, index }))
    .sort((a, b) => rank(a.tile) - rank(b.tile) || a.index - b.index)
    .map(({ tile }) => tile);
}

export type AudioDockInput = {
  canPublish: boolean;
  audioConnection?: "pending" | "failed" | "ready";
  isMicOn: boolean;
  /** A requested mic may still be waiting on permission or publishing. */
  micRequested?: boolean;
  hostMuteLocked: boolean;
  isHandRaised: boolean;
  isHost: boolean;
  /** The browser refused or lost the microphone. */
  micUnavailable?: boolean;
};

export type AudioDockModel = {
  /** The one slot that changes with role: the microphone or the hand. */
  primary:
    | { kind: "mic"; label: string; pressed: boolean; locked: boolean; status: string; hint: string }
    | { kind: "hand"; label: string; pressed: boolean; status: string; hint: string }
    | { kind: "retry"; label: string; pressed: false; status: string; hint: string };
  /** A host's leave ends the Lynk for everyone (requestLeave confirms it). */
  exit: { label: string };
};

/**
 * Copy follows docs/04-glossary.md: "Mute"/"Unmute" captions, "Raise hand" /
 * "Lower hand", "Leave", "End for everyone". A label says what the control
 * does now.
 */
export function audioDock(input: AudioDockInput): AudioDockModel {
  const micRequested = input.micRequested ?? input.isMicOn;
  if (input.audioConnection === "failed") return {
    primary: { kind: "retry", label: "Reconnect audio", pressed: false, status: "Audio disconnected", hint: "Tap to reconnect" },
    exit: { label: input.isHost ? "End" : "Leave" },
  };
  const pending = input.audioConnection === "pending";
  const primary: AudioDockModel["primary"] = input.canPublish
    ? {
        kind: "mic",
        label: input.hostMuteLocked
          ? micRequested ? "Stay off" : "Muted by host"
          : micRequested
            ? "Mute"
            : "Unmute",
        pressed: input.isMicOn,
        locked: input.hostMuteLocked,
        // What is true now, then what a tap does: "Mute" alone reads as a
        // state ("I'm muted") when it is an action.
        status: input.hostMuteLocked
          ? micRequested ? "Paused by host" : "Muted by host"
          : pending
            ? "Connecting audio…"
          : input.micUnavailable
            ? "Mic unavailable"
            : input.isMicOn
              ? "Mic on"
              : micRequested ? "Opening microphone…" : "Muted",
        hint: input.hostMuteLocked
          ? micRequested ? "Tap to stay off" : "Wait for the host"
          : pending
            ? micRequested ? "Tap to cancel unmute" : "Microphone off until connected"
          : input.micUnavailable
            ? micRequested ? "Tap to turn off" : "Check your audio settings"
            : input.isMicOn
              ? "Tap to mute"
              : micRequested ? "Tap to cancel" : "Tap to unmute",
      }
    : {
        kind: "hand",
        label: input.isHandRaised ? "Lower hand" : "Raise hand",
        pressed: input.isHandRaised,
        status: input.isHandRaised ? "Hand raised" : "Listening",
        hint: input.isHandRaised ? "Tap to lower it" : "Raise your hand to speak",
      };
  return {
    primary,
    exit: { label: input.isHost ? "End" : "Leave" },
  };
}

/** "1 person", "12 people" (glossary rule 6). */
export function peopleCount(n: number): string {
  return `${n} ${n === 1 ? "person" : "people"}`;
}
