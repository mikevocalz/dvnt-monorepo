/**
 * Video Chat API Client
 * Calls Supabase Edge Functions for video room operations
 */

import { Platform } from "react-native";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { freshChannel } from "@dvnt/app/lib/supabase/realtime";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";
import {
  bindRoomSnapshotChanges,
  createRoomSnapshotSync,
} from "../sneaky-lynk/api/room-snapshot-sync";
import type { PrivateRoomMessage } from "../sneaky-lynk/api/private-room-chat";
import type {
  VideoRoom,
  JoinRoomResponse,
  CreateRoomResponse,
  RefreshTokenResponse,
  RoomMember,
  RoomEvent,
} from "./types";

interface ApiResponse<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    /** Structured detail payload for errors that render rich UX
     *  (currently capacity: { reason, current, max, isHost }). */
    detail?: Record<string, unknown>;
  };
}

const ROOM_UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function resolveRealtimeRoomId(roomId: string): Promise<string | null> {
  if (!ROOM_UUID_REGEX.test(roomId)) {
    return roomId;
  }

  const { data: room, error } = await supabase
    .from("video_rooms")
    .select("id")
    .eq("uuid", roomId)
    .single();

  if (error) throw error;
  return room?.id != null ? String(room.id) : null;
}

async function callEdgeFunction<T>(
  functionName: string,
  body: Record<string, unknown>,
  options?: { isCurrent?: () => boolean },
): Promise<ApiResponse<T>> {
  try {
    if (options?.isCurrent && !options.isCurrent()) return { ok: false, error: { code: "cancelled", message: "Request cancelled" } };
    const token = await requireBetterAuthToken();
    // Auth hydration can outlive Stop, navigation or an account switch.
    if (options?.isCurrent && !options.isCurrent()) return { ok: false, error: { code: "cancelled", message: "Request cancelled" } };

    const { data, error } = await supabase.functions.invoke<ApiResponse<T>>(
      functionName,
      {
        body,
        headers: { Authorization: `Bearer ${token}` },
      },
    );

    if (error) {
      let message = error.message || "Edge function error";
      let code = "internal_error";
      let detail: Record<string, unknown> | undefined;
      const response = (error as any)?.context;

      if (response) {
        try {
          const payload = await response.clone().json();
          console.error(
            `[VideoApi] ${functionName} http error payload:`,
            payload,
          );
          code = payload?.error?.code || code;
          detail = payload?.error?.detail;
          message =
            payload?.error?.message ||
            payload?.message ||
            `${response.status} ${response.statusText}` ||
            message;
        } catch {
          try {
            const text = await response.clone().text();
            console.error(`[VideoApi] ${functionName} http error text:`, text);
            message =
              text || `${response.status} ${response.statusText}` || message;
          } catch {
            console.error(`[VideoApi] ${functionName} invoke error:`, error);
            console.error(
              `[VideoApi] ${functionName} error details:`,
              JSON.stringify(error),
            );
          }
        }
      } else {
        console.error(`[VideoApi] ${functionName} invoke error:`, error);
        console.error(
          `[VideoApi] ${functionName} error details:`,
          JSON.stringify(error),
        );
      }

      return {
        ok: false,
        error: {
          code,
          message,
          detail,
        },
      };
    }

    // Log the raw response for debugging
    if (!data || (data as any)?.ok === false) {
      console.error(
        `[VideoApi] ${functionName} returned not-ok:`,
        JSON.stringify(data),
      );
    }

    return data as ApiResponse<T>;
  } catch (err: any) {
    console.error(`[VideoApi] ${functionName} error:`, err);
    return {
      ok: false,
      error: {
        code: "internal_error",
        message: err.message || "Network error",
      },
    };
  }
}

/** A join burst reloads each client's roster at most this often. */
const ROSTER_MIN_RELOAD_MS = 400;

let memberSubscriptionId = 0;

export const videoApi = {
  /**
   * Create a new video room
   */
  async createRoom(params: {
    title: string;
    isPublic?: boolean;
    maxParticipants?: number;
  }): Promise<ApiResponse<CreateRoomResponse>> {
    return callEdgeFunction<CreateRoomResponse>("video_create_room", params);
  },

  /**
   * Join a video room and get Fishjam token
   */
  async joinRoom(
    roomId: string,
    anonymous = false,
    options?: { isCurrent?: () => boolean; mediaTransportVersion?: 1 },
  ): Promise<ApiResponse<JoinRoomResponse>> {
    return callEdgeFunction<JoinRoomResponse>("video_join_room", {
      roomId,
      anonymous,
      platform: Platform.OS,
      // Declares the conference path; without it a fishjam-webrtc room refuses.
      ...(options?.mediaTransportVersion ? { mediaTransportVersion: options.mediaTransportVersion } : {}),
    }, { isCurrent: options?.isCurrent });
  },

  /**
   * Refresh Fishjam token for an active session
   */
  async refreshToken(
    roomId: string,
    currentJti?: string,
  ): Promise<ApiResponse<RefreshTokenResponse>> {
    return callEdgeFunction<RefreshTokenResponse>("video_refresh_token", {
      roomId,
      currentJti,
    });
  },

  /**
   * Kick a user from the room (temporary)
   */
  async kickUser(params: {
    roomId: string;
    targetUserId: string;
    reason?: string;
  }, options?: { isCurrent?: () => boolean }): Promise<ApiResponse<{ kicked: boolean }>> {
    return callEdgeFunction("video_kick_user", params, options);
  },

  /**
   * Ban a user from the room (persistent)
   */
  async banUser(params: {
    roomId: string;
    targetUserId: string;
    reason?: string;
    durationMinutes?: number;
  }): Promise<ApiResponse<{ banned: boolean; expiresAt?: string }>> {
    return callEdgeFunction("video_ban_user", params);
  },

  /**
   * Change a user's role (host only)
   */
  async changeRole(params: {
    roomId: string;
    targetUserId: string;
    newRole: "co-host" | "participant" | "speaker" | "listener";
  }, options?: { isCurrent?: () => boolean }): Promise<ApiResponse<{ changed: boolean; role: string }>> {
    // The audio stage does not deploy or replace the video co-host endpoint.
    const endpoint = params.newRole === "speaker" || params.newRole === "listener"
      ? "lynk_audio_stage"
      : "video_change_role";
    return callEdgeFunction(endpoint, params, options);
  },

  /**
   * Mute a participant (host/co-host)
   */
  async mutePeer(params: {
    roomId: string;
    targetUserId: string;
  }, options?: { isCurrent?: () => boolean }): Promise<ApiResponse<{ muted: boolean }>> {
    return callEdgeFunction("video_mute_peer", params, options);
  },

  /**
   * Mute ALL participants (host only)
   */
  async muteAll(roomId: string, options?: { isCurrent?: () => boolean }): Promise<ApiResponse<{ mutedAll: boolean }>> {
    return callEdgeFunction("video_mute_all", { roomId, action: "mute" }, options);
  },

  /**
   * Unmute ALL participants (host only)
   */
  async unmuteAll(
    roomId: string,
    options?: { isCurrent?: () => boolean },
  ): Promise<ApiResponse<{ unmutedAll: boolean }>> {
    return callEdgeFunction("video_mute_all", { roomId, action: "unmute" }, options);
  },

  /**
   * Request a participant to unmute (host/co-host sends unmute_peer event)
   */
  async unmutePeer(params: {
    roomId: string;
    targetUserId: string;
  }, options?: { isCurrent?: () => boolean }): Promise<ApiResponse<{ unmuted: boolean }>> {
    return callEdgeFunction("video_mute_peer", { ...params, action: "unmute" }, options);
  },

  /**
   * End the room (host only)
   */
  async endRoom(roomId: string): Promise<ApiResponse<{ ended: boolean }>> {
    return callEdgeFunction("video_end_room", { roomId });
  },

  /**
   * Get room details
   */
  async getRoom(roomId: string): Promise<VideoRoom | null> {
    const { data, error } = await supabase
      .from("video_rooms")
      .select("*")
      .eq("id", roomId)
      .single();

    if (error || !data) return null;

    return {
      id: data.id,
      title: data.title,
      sweetSpicyMode: data.sweet_spicy_mode || "sweet",
      isPublic: data.is_public,
      status: data.status,
      maxParticipants: data.max_participants,
      fishjamRoomId: data.fishjam_room_id,
      createdBy: data.created_by,
      createdAt: data.created_at,
      endedAt: data.ended_at,
    };
  },

  /**
   * Get room members
   */
  async getRoomMembers(roomId: string): Promise<RoomMember[]> {
    const internalRoomId = await resolveRealtimeRoomId(roomId);
    if (!internalRoomId) throw new Error("Room not found or access unavailable");

    // TWO queries, joined here, rather than one PostgREST embed.
    //
    // This read was `users!inner(username, avatar)`, and there is no foreign
    // key between `video_room_members.user_id` (a text auth id) and `users`, so
    // PostgREST answered every single call with
    // `PGRST200: Could not find relationship`. The `return []` below then
    // swallowed it — so the roster was ALWAYS empty, silently. That is why a
    // host saw their own tile and nobody else's: remote tiles are built from
    // this list, and this list never had anyone in it.
    //
    // The fix is not an FK. Adding one would put a constraint on the join
    // write path, where a failed insert costs someone their seat in a live
    // room. Two reads and a Map cost one extra round trip and can't fail
    // that way.
    //
    // The roster comes from the lynk_room_roster RPC, not the table: clients
    // have no SELECT on video_room_members.user_id (migration
    // 20261003150200), because for an anonymous member it is their auth id.
    // The RPC returns `member:<row id>` in its place for anonymous members
    // other than the caller; the moderation edge functions resolve it.
    const appearanceRoster = await supabase.rpc("lynk_room_roster_with_appearance", { p_room_id: internalRoomId });
    const { data: rows, error } = appearanceRoster.error?.code === "PGRST202"
      ? await supabase.rpc("lynk_room_roster", { p_room_id: internalRoomId })
      : appearanceRoster;
    const data = (rows as any[] | null)?.filter((m) => m.status === "active");

    if (error || !data) {
      // Loud on purpose. The silent version of this line hid the bug above for
      // as long as the feature has existed.
      if (error) throw error;
      throw new Error("Room roster response was empty");
    }

    // Anonymous rows never get a profile lookup, own row included: the tile
    // shows the label, and a handle would match nothing anyway.
    const authIds = [
      ...new Set(
        data
          .filter((m: any) => !m.is_anonymous)
          .map((m: any) => m.user_id)
          .filter(Boolean),
      ),
    ];
    const profileByAuthId = new Map<string, { username?: string; avatar?: any }>();
    if (authIds.length > 0) {
      const { data: users, error: usersError } = await supabase
        .from("users")
        // `avatar` is a relation (`avatar_id` -> media), not a column — the
        // same shape every other user read in the app uses.
        .select("auth_id, username, first_name, avatar:avatar_id(url)")
        .in("auth_id", authIds);
      if (usersError) {
        // A failed request is retryable, not a successful nameless roster.
        // Missing individual profiles still render as Guest below.
        throw usersError;
      }
      for (const u of users ?? []) {
        profileByAuthId.set((u as any).auth_id, u as any);
      }
    }

    return data.map((m: any) => {
      const profile = profileByAuthId.get(m.user_id);
      return {
        roomId: m.room_id,
        userId: m.user_id,
        role: m.role,
        status: m.status,
        handRaised: !!m.hand_raised,
        ...(typeof m.rtc_peer_id === "string" ? { rtcPeerId: m.rtc_peer_id } : {}),
        joinedAt: m.joined_at,
        leftAt: m.left_at,
        username: profile?.username,
        displayName: (profile as any)?.first_name || profile?.username,
        avatar: profile?.avatar?.url,
        // Needed for the member's stable room id — see `lynk-participants.ts`.
        isAnonymous: m.is_anonymous ?? false,
        anonLabel: m.anon_label ?? null,
        roomMemberId: Object.hasOwn(m, "room_nickname") && Number.isInteger(m.member_id) ? m.member_id : undefined,
        roomAppearanceSupported: m.is_anonymous && Object.hasOwn(m, "room_nickname"),
        roomNickname: m.is_anonymous ? m.room_nickname ?? null : null,
        roomAvatarPreset: m.is_anonymous ? m.room_avatar_preset ?? null : null,
      };
    });
  },

  /**
   * Change only the current anonymous membership’s presentation.
   */
  async setMyRoomAppearance(roomId: string, memberId: number, nickname: string, avatarPreset: string | null): Promise<void> {
    const internalRoomId = await resolveRealtimeRoomId(roomId);
    if (!internalRoomId) throw new Error("Room not found or access unavailable");
    const { data, error } = await supabase.rpc("lynk_set_my_room_appearance", {
      p_room_id: internalRoomId,
      p_member_id: memberId,
      p_nickname: nickname,
      p_preset: avatarPreset,
    });
    if (error || data !== true) throw new Error("This room identity could not be changed");
  },

  async readPrivateRoomChat(roomId: string, memberId: number, peerId: number | null): Promise<PrivateRoomMessage[]> {
    const internalRoomId = await resolveRealtimeRoomId(roomId);
    if (!internalRoomId) throw new Error("Room is unavailable");
    const { data, error } = await supabase.rpc("lynk_private_chat_read", {
      p_room_id: internalRoomId,
      p_self_member_id: memberId,
      p_peer_member_id: peerId,
    });
    if (error || !Array.isArray(data)) throw new Error("Private chat is unavailable");
    return data as PrivateRoomMessage[];
  },

  async sendPrivateRoomChat(roomId: string, memberId: number, peerId: number, requestId: string, body: string): Promise<void> {
    const internalRoomId = await resolveRealtimeRoomId(roomId);
    if (!internalRoomId) throw new Error("Room is unavailable");
    const { data, error } = await supabase.rpc("lynk_private_chat_send", {
      p_room_id: internalRoomId,
      p_self_member_id: memberId,
      p_peer_member_id: peerId,
      p_request_id: requestId,
      p_body: body,
    });
    if (error || data !== true) throw new Error("Private message could not be sent");
  },

  /** Get public rooms. */
  async getPublicRooms(): Promise<VideoRoom[]> {
    const { data, error } = await supabase
      .from("video_rooms")
      .select("*")
      .eq("is_public", true)
      .eq("status", "open")
      .order("created_at", { ascending: false })
      .limit(50);

    if (error || !data) return [];

    return data.map((r) => ({
      id: r.id,
      title: r.title,
      sweetSpicyMode: r.sweet_spicy_mode || "sweet",
      isPublic: r.is_public,
      status: r.status,
      maxParticipants: r.max_participants,
      fishjamRoomId: r.fishjam_room_id,
      createdBy: r.created_by,
      createdAt: r.created_at,
      endedAt: r.ended_at,
    }));
  },

  /**
   * Get user's rooms (as member)
   */
  async getMyRooms(): Promise<VideoRoom[]> {
    // No user_id filter: clients cannot read that column (migration
    // 20261003150200), and this used supabase.auth.getUser(), which has no
    // GoTrue user under Better Auth. The SELECT policy already limits the
    // visible rows to rooms the caller is a member or host of, so every room
    // reachable from a visible row is one of theirs.
    const { data: rows, error } = await supabase
      .from("video_room_members")
      .select(
        `
        room_id,
        video_rooms!inner(*)
      `,
      )
      .eq("video_rooms.status", "open");

    const seen = new Set<number>();
    const data = (rows as any[] | null)?.filter((m) => {
      if (seen.has(m.room_id)) return false;
      seen.add(m.room_id);
      return true;
    });

    if (error || !data) return [];

    return data.map((m: any) => ({
      id: m.video_rooms.id,
      title: m.video_rooms.title,
      sweetSpicyMode: m.video_rooms.sweet_spicy_mode || "sweet",
      isPublic: m.video_rooms.is_public,
      status: m.video_rooms.status,
      maxParticipants: m.video_rooms.max_participants,
      fishjamRoomId: m.video_rooms.fishjam_room_id,
      createdBy: m.video_rooms.created_by,
      createdAt: m.video_rooms.created_at,
      endedAt: m.video_rooms.ended_at,
    }));
  },

  /**
   * Subscribe to room events (for kick/ban/end notifications)
   */
  subscribeToRoomEvents(
    roomId: string,
    userId: string,
    onEvent: (event: RoomEvent) => void,
  ) {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;

    void (async () => {
      const realtimeRoomId = await resolveRealtimeRoomId(roomId);
      if (!realtimeRoomId || cancelled) return;

      const own = await supabase.rpc("my_lynk_event_handle", { p_room_id: realtimeRoomId });
      if (cancelled) return;
      const ownRoomHandle = typeof own.data === "string" ? own.data : userId;
      channel = freshChannel(`video_room_events:${realtimeRoomId}`)
        .on(
          "postgres_changes",
          {
            event: "INSERT",
            schema: "public",
            table: "video_room_events",
            filter: `room_id=eq.${realtimeRoomId}`,
          },
          (payload) => {
            if (cancelled) return;
            const event = payload.new as any;
            // Only process events targeting this user or room-wide events
            if (
              !event.target_id ||
              event.target_id === userId ||
              event.target_id === ownRoomHandle ||
              event.type === "room_ended"
            ) {
              onEvent({
                id: event.id,
                roomId: event.room_id,
                type: event.type,
                actorId: event.actor_id,
                targetId: event.target_id === ownRoomHandle ? userId : event.target_id,
                payload: event.payload,
                createdAt: event.created_at,
              });
            }
          },
        )
        .subscribe();
    })().catch((error) => {
      if (!cancelled) console.error("[video] room event subscription failed:", error);
    });

    return () => {
      cancelled = true;
      if (channel) {
        supabase.removeChannel(channel);
      }
    };
  },

  /**
   * Subscribe after admission. Initial and reconnect snapshots come through
   * onSync; the legacy callback remains available for presence notifications.
   * DB row payloads are never used to identify anonymous members.
   */
  subscribeToMembers(
    roomId: string,
    onMemberChange: (
      member: RoomMember,
      eventType: "INSERT" | "UPDATE" | "DELETE",
    ) => void,
    options?: {
      onSync?: (members: RoomMember[]) => void;
      onError?: (error: unknown) => void;
    },
  ) {
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let previous: RoomMember[] = [];
    let hasSnapshot = false;
    let sync: ReturnType<typeof createRoomSnapshotSync<RoomMember[]>> | null = null;
    let setupRetry: ReturnType<typeof setTimeout> | undefined;
    const reportError = (error: unknown) => {
      if (cancelled) return;
      console.error("[video] member sync failed:", error);
      options?.onError?.(error);
    };

    const start = async () => {
      const realtimeRoomId = await resolveRealtimeRoomId(roomId);
      if (cancelled) return;
      if (!realtimeRoomId) throw new Error("Room not found or access unavailable");

      sync = createRoomSnapshotSync({
        load: () => videoApi.getRoomMembers(realtimeRoomId),
        onError: reportError,
        minIntervalMs: ROSTER_MIN_RELOAD_MS,
        onSnapshot: (members) => {
          const before = new Map(previous.map((member) => [member.userId, member]));
          const after = new Map(members.map((member) => [member.userId, member]));
          // Snapshot consumers don't announce everyone as a new arrival on
          // first admission. Legacy consumers still receive their initial set.
          if (hasSnapshot || !options?.onSync) {
            for (const member of members) {
              const old = before.get(member.userId);
              if (!old) onMemberChange(member, "INSERT");
              else if (JSON.stringify(old) !== JSON.stringify(member)) {
                onMemberChange(member, "UPDATE");
              }
            }
            for (const member of previous) {
              if (!after.has(member.userId)) {
                onMemberChange({ ...member, status: "left", handRaised: false }, "DELETE");
              }
            }
          }
          previous = members;
          hasSnapshot = true;
          options?.onSync?.(members);
        },
      });
      // Native room state and presence indicators may subscribe concurrently.
      // Isolate consumers so freshChannel does not sweep another live listener.
      channel = bindRoomSnapshotChanges(
        freshChannel(`video_room_members:${realtimeRoomId}:consumer-${++memberSubscriptionId}`),
        "video_room_members",
        realtimeRoomId,
        sync.invalidate,
      ).subscribe((status, error) => {
        if (cancelled) return;
        if (status === "SUBSCRIBED") sync?.invalidate();
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          reportError(error ?? new Error(`Member subscription ${status.toLowerCase()}`));
        }
      });
      // REST can succeed even when the websocket handshake is blocked.
      // SUBSCRIBED invalidates again to close the initial read/listen gap.
      sync.invalidate();
    };
    const connect = () => {
      if (cancelled) return;
      void start().catch((error) => {
        sync?.stop();
        sync = null;
        if (channel) void supabase.removeChannel(channel);
        channel = null;
        reportError(error);
        if (!cancelled) setupRetry = setTimeout(connect, 2_000);
      });
    };
    connect();

    return () => {
      if (cancelled) return;
      cancelled = true;
      if (setupRetry !== undefined) clearTimeout(setupRetry);
      sync?.stop();
      if (channel) void supabase.removeChannel(channel);
    };
  },
};
