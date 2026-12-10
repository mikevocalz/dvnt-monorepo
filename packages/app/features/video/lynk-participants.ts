/**
 * Sneaky Lynk participants: the Supabase roster joined to conference media.
 *
 * Identity comes from the roster (`video_room_members`). Media comes from the
 * Fishjam conference, keyed by the Fishjam peer id that video_join_room commits
 * to the member's row (`rtc_peer_id`), so a peer only renders as the member the
 * server granted it to.
 *
 * `peerIdForMember` is the room's stable, path-safe id for a member. Speaking
 * presence (`lib/lynk/speaking-presence.ts`) and the web room key on it. It
 * also still mirrors `peerIdFor` in `lynk-moq-token`, which the Lynk Live route
 * uses (open item D); change both together.
 */

import type { MemberRole, Participant, RoomMember } from "./types";

/** Path-safe peer id derived from a member. */
export function peerIdForMember(
  userId: string,
  anonLabel?: string | null,
): string {
  if (anonLabel) {
    const n = anonLabel.match(/(\d+)/)?.[1] ?? "0";
    return `anon-${n}`;
  }
  return userId.replace(/[^a-zA-Z0-9_-]/g, "");
}

/** Conference media for one Fishjam peer (see useLynkConference). */
export interface ConferencePeerLike {
  video: unknown | null;
  hasAudio: boolean;
  /** Fishjam voice activity (`useVAD`) for this peer. */
  speaking?: boolean;
}

/**
 * Every active member is listed (someone with no camera or microphone is still
 * in the room); media is attached only to members whose roster `rtcPeerId`
 * has live conference media. The local user is excluded: the screen renders
 * its own preview.
 */
export function mergeParticipants(input: {
  members: RoomMember[];
  conference: ReadonlyMap<string, ConferencePeerLike>;
  localUserId?: string;
}): Participant[] {
  const { members, conference, localUserId } = input;
  return members
    .filter((m) => m.status === "active" && m.userId !== localUserId)
    .map((m) => {
      const peerId = peerIdForMember(m.userId, m.anonLabel);
      const media = m.rtcPeerId ? conference.get(m.rtcPeerId) : undefined;
      return {
        odId: peerId,
        oderId: peerId,
        userId: m.userId,
        username: m.username,
        displayName: m.displayName || m.username,
        avatar: m.avatar,
        role: (m.role || "participant") as MemberRole,
        isLocal: false,
        isCameraOn: !!media?.video,
        isMicOn: !!media?.hasAudio,
        // Screen share is deferred (feature decision 6); never faked.
        isScreenSharing: false,
        videoStream: media?.video ?? undefined,
        ...(media?.speaking ? { isSpeaking: true } : {}),
        ...(m.rtcPeerId ? { rtcPeerId: m.rtcPeerId } : {}),
        isAnonymous: m.isAnonymous ?? false,
        anonLabel: m.anonLabel ?? null,
        isHandRaised: !!m.handRaised,
      } satisfies Participant;
    });
}
