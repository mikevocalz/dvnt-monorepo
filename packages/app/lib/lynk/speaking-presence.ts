/**
 * Pure reducer behind `useSpeakingPresence`. No React and no Supabase, so the
 * merge rules are testable without a channel.
 *
 * Each client detects its OWN voice activity and broadcasts the boolean; every
 * other client merges what it receives. That is what these events are. The web
 * conference also reads Fishjam's server VAD (`speakingPeerIds` from
 * `FishjamConference`).
 */

import { peerIdForMember } from "../../features/video/lynk-participants.ts";

/** Match the public media path; wait for a label rather than expose an anon id. */
export function speakingSenderId(user: {
  id: string;
  isAnonymous?: boolean;
  anonLabel?: string | null;
}): string | undefined {
  if (!user.id || (user.isAnonymous && !user.anonLabel)) return undefined;
  return peerIdForMember(user.id, user.anonLabel);
}

/** One client telling the room whether it is currently speaking. */
export interface SpeakingEvent {
  userId: string;
  speaking: boolean;
}

export type SpeakingMap = Readonly<Record<string, boolean>>;

/**
 * Merge one event into the map. Returns the SAME object when nothing changed —
 * a room of six people flips these several times a second, and a fresh object
 * per event would re-render every tile on every syllable.
 *
 * `selfUserId` is dropped: the local ring comes from `useSpeakingDetection`
 * directly, and echoing our own broadcast back would make it lag the room by a
 * round-trip.
 */
export function applySpeakingEvent(
  prev: SpeakingMap,
  event: SpeakingEvent,
  selfUserId?: string,
): SpeakingMap {
  const { userId, speaking } = event;
  if (!userId || userId === selfUserId) return prev;
  if (!!prev[userId] === speaking) return prev;
  const next = { ...prev, [userId]: speaking };
  // Only truthy entries are ever read, so a `false` is a delete — otherwise the
  // map grows one permanent key per person who ever spoke in a long room.
  if (!speaking) delete next[userId];
  return next;
}
