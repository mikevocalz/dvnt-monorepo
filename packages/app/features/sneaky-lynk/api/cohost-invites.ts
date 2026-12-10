/**
 * Co-host invitations for Lynk rooms.
 *
 * The host used to promote someone with `videoApi.changeRole`, which flips their
 * role underneath them. That is correct for a demotion and wrong for asking
 * someone to take on a seat: it needs consent, it needs to reach someone who
 * isn't already staring at the room, and it needs to survive the invitee closing
 * the app. So an invite is a durable pending row, and the notification points at
 * it — `changeRole` remains for demote/remove, which are decisions the host owns.
 *
 * Every read and write goes through the `lynk-cohost-invite` Edge Function. A
 * client that could write the table could make itself a co-host, and a client
 * that could read it saw who invited whom, so clients have no grant on it
 * (20261210180000_sneaky_lynk_event_seats.sql).
 */

import { isOpenCohostInvitation, type CohostEventWindow } from "../cohost-invite-policy";
import { getCurrentUserAuthId } from "@dvnt/app/lib/api/auth-helper";
import { supabase, getBridgeRequestEpoch } from "@dvnt/app/lib/supabase/client";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";

export interface LynkCohostInvite {
  id: number;
  roomId: number;
  roomUuid: string | null;
  roomTitle: string | null;
  inviterId: string;
  status: "pending" | "accepted" | "declined";
  createdAt: string;
}

type ResponseScope = { isCurrent?: () => boolean };

/** One row of the edge function's "list" answer. */
interface PendingInviteRow {
  id: number;
  room_id: number;
  inviter_id: string;
  status: LynkCohostInvite["status"];
  created_at: string;
  video_rooms: { uuid: string; title: string | null; status: string; created_at: string | null; ends_at: string | null } | null;
}

async function call<T>(body: Record<string, unknown>, options?: ResponseScope): Promise<T> {
  if (options?.isCurrent?.() === false) throw new Error("Your account changed");
  const token = await requireBetterAuthToken();
  if (options?.isCurrent?.() === false) throw new Error("Your account changed");
  const { data, error } = await supabase.functions.invoke(
    "lynk-cohost-invite",
    { body, headers: { "x-auth-token": token } },
  );
  if (error) throw error;
  if (!data?.ok) {
    // Keep the server's typed reason (event_seats_sold, cohost_taken) so
    // cohostInviteErrorMessage can map it without matching message text.
    const refusal = new Error(data?.error?.message || "Couldn't save your response") as Error & { reason?: string };
    if (typeof data?.error?.reason === "string") refusal.reason = data.error.reason;
    throw refusal;
  }
  return data.data as T;
}

export const lynkCohostInvites = {
  /** Host → "come co-host this". `roomId` may be the uuid or the integer id. */
  invite: (roomId: string | number, targetUserId: string) =>
    call<{ inviteId: number }>({ action: "invite", roomId, targetUserId }),

  /**
   * Accept. Returns the room uuid so the caller can route straight in — the
   * whole point of the flow is that saying yes puts you in the room, already
   * elevated, without a second navigation decision.
   */
  accept: (inviteId: number, options?: ResponseScope) =>
    call<{ status: "accepted"; roomId: string; role: "co-host" }>({
      action: "accept",
      inviteId,
    }, options),

  decline: (inviteId: number, options?: ResponseScope) =>
    call<{ status: "declined" }>({ action: "decline", inviteId }, options),

  /**
   * This user's OPEN invites, newest first. Used by the notification list and
   * the toast; a closed invite is history and belongs to the notifications feed,
   * not here.
   */
  async listPending(userId: string, options?: ResponseScope): Promise<LynkCohostInvite[]> {
    if (!userId) return [];
    const epoch = getBridgeRequestEpoch();
    const assertCurrent = () => {
      if (getBridgeRequestEpoch() !== epoch || options?.isCurrent?.() === false)
        throw new Error("Your account changed");
    };
    assertCurrent();
    const currentAuthId = await getCurrentUserAuthId();
    assertCurrent();
    if (currentAuthId !== userId) throw new Error("Your account changed");
    let data: PendingInviteRow[];
    try {
      ({ invites: data } = await call<{ invites: PendingInviteRow[] }>({ action: "list" }, options));
    } catch (error) {
      assertCurrent();
      console.error("[lynkCohostInvites] listPending:", (error as Error).message);
      throw new Error("Couldn't load co-host invitations");
    }
    assertCurrent();

    // Event rooms may have an expired creation-time deadline but a current
    // scheduled plan window. Use only event rows this account may already read;
    // this presentation lookup grants no event admission or hosting authority.
    const roomIds = [...new Set<string>(data.flatMap((row) =>
      row.video_rooms?.status === "open" && row.video_rooms.uuid ? [String(row.video_rooms.uuid)] : []))];
    const windows = new Map<string, CohostEventWindow>();
    const ambiguous = new Set<string>();
    if (roomIds.length) {
      const { data: events, error: eventError } = await supabase.from("events")
        .select("lynk_room_id, start_date, end_date, status")
        .in("lynk_room_id", roomIds)
        .setHeader("x-dvnt-bridge-epoch", epoch);
      assertCurrent();
      if (eventError) throw new Error("Couldn't load co-host invitations");
      for (const event of events ?? []) {
        const id = String(event.lynk_room_id);
        if (windows.has(id)) ambiguous.add(id);
        windows.set(id, event);
      }
    }

    return data
      // A room that ended takes its invites with it — showing "join" for a dead
      // room is the dead-end this flow exists to avoid.
      .filter((r) => !ambiguous.has(r.video_rooms?.uuid ?? "") &&
        isOpenCohostInvitation(r.video_rooms, Date.now(), windows.get(r.video_rooms?.uuid ?? "")))
      .map((r) => ({
        id: r.id,
        roomId: r.room_id,
        roomUuid: r.video_rooms?.uuid ?? null,
        roomTitle: r.video_rooms?.title ?? null,
        inviterId: r.inviter_id,
        status: r.status,
        createdAt: r.created_at,
      }));
  },
};
