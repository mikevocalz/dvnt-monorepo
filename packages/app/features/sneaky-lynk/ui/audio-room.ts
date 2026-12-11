/**
 * Audio-only Lynk preview: the pure decisions behind `AudioRoomView`.
 *
 * Kept free of React and the DOM so `node --test` can check the gate, the
 * order on stage and the dock mapping without a browser.
 */

/**
 * Default-off preview switch. A static member read on purpose: Metro inlines
 * `process.env.EXPO_PUBLIC_*` only when written out like this, and the web
 * build defines it in `apps/web/next.config.ts`. The dynamic lookup inside
 * `isFeatureEnabled` is not inlined into a browser bundle, so it always reads
 * as off there.
 */
export const AUDIO_ROOM_PREVIEW_FLAG =
  process.env.EXPO_PUBLIC_FF_SNEAKY_LYNK_AUDIO_ROOM_PREVIEW === "true" ||
  process.env.EXPO_PUBLIC_FF_SNEAKY_LYNK_AUDIO_ROOM_PREVIEW === "1";

/**
 * The audio view needs the flag AND the server's `video_rooms.has_video`
 * saying false. `undefined` (snapshot not loaded) stays on the legacy view, so
 * the `hasVideo` URL param, cameras being off, or no video tracks never choose
 * this view.
 */
export function shouldUseAudioRoomView(
  flag: boolean,
  serverHasVideo: boolean | undefined,
): boolean {
  return flag && serverHasVideo === false;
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
  isMicOn: boolean;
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
    | { kind: "hand"; label: string; pressed: boolean; status: string; hint: string };
  /** A host's leave ends the Lynk for everyone (requestLeave confirms it). */
  exit: { label: string };
};

/**
 * Copy follows docs/04-glossary.md: "Mute"/"Unmute" captions, "Raise hand" /
 * "Lower hand", "Leave", "End for everyone". A label says what the control
 * does now.
 */
export function audioDock(input: AudioDockInput): AudioDockModel {
  const primary: AudioDockModel["primary"] = input.canPublish
    ? {
        kind: "mic",
        label: input.hostMuteLocked
          ? "Muted by host"
          : input.isMicOn
            ? "Mute"
            : "Unmute",
        pressed: input.isMicOn,
        locked: input.hostMuteLocked,
        // What is true now, then what a tap does: "Mute" alone reads as a
        // state ("I'm muted") when it is an action.
        status: input.hostMuteLocked
          ? "Muted by host"
          : input.micUnavailable
            ? "Mic unavailable"
            : input.isMicOn
              ? "Mic on"
              : "Muted",
        hint: input.hostMuteLocked
          ? "Wait for the host"
          : input.micUnavailable
            ? "Check your audio settings"
            : input.isMicOn
              ? "Tap to mute"
              : "Tap to unmute",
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
