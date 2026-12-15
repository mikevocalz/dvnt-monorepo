"use client";
import { usePostPreviewLease } from "@dvnt/app/lib/media/use-post-preview-lease";
import { FollowRequestsSetting } from "@dvnt/app/features/settings/follow-requests-setting.web";
import { cohostActivityRoute } from "@dvnt/app/features/sneaky-lynk/cohost-invite-policy";
import { markActivityRead, markAllActivityRead } from "@dvnt/app/lib/activity/mark-activity-read";
import { webEventDetailRoute } from "@dvnt/app/lib/events/event-detail-route";

/**
 * Activity / Notifications screen — WEB variant (port of native
 * `app/(protected)/(tabs)/activity.tsx`). MOBILE is the source of truth.
 *
 * Law 1 (data wiring is sacred): imports/calls the EXACT same hooks + mutations
 * native uses — useActivitiesQuery, useLikedActivitiesQuery, the activity-store
 * (markActivityAsRead / subscribeToNotifications / followedUsers), useFollow,
 * useBootstrapNotifications, notificationsApiClient.markAllAsRead, the
 * unread-counts + ui stores, usersApi / eventsApi / privileged for follow-back
 * and co-organizer invites. Every notification type, the 6 tabs, mark-read,
 * follow-back, and empty/loading states are ported.
 *
 * Law 2 (lists on web = TanStack Virtual, never FlatList/FlashList/LegendList):
 * both the activity list and the liked list are virtualized over a scroll
 * container, mirroring home/screen.web.tsx + blocked.web.tsx.
 *
 * Law 3 (NativeWind interop off): raw semantic HTML + Tailwind className only.
 * No <View>/<Text>. Avatars are rounded squares (rounded-xl), never circles.
 *
 * State (active tab) lives in a tiny zustand store; per-row thumbnail and
 * invite-button state lives in per-row stores (activity-row-stores.ts).
 */

import { eventActivityRoute, activitySenderLabel } from "@dvnt/app/lib/activity/event-activity";
import { useEffect, useMemo, useRef } from "react";
import { create, useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import { useRouter } from "solito/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { notificationKeys } from "@dvnt/app/lib/notifications/query-keys";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Heart,
  MessageCircle,
  UserPlus,
  AtSign,
  Bell,
  BellOff,
  CheckCheck,
  Calendar,
  Radio,
  ImageOff,
  Megaphone,
} from "lucide-react";

import {
  useActivitiesQuery,
  useLikedActivitiesQuery,
  activityKeys,
  type Activity,
  type LikedActivity,
} from "@dvnt/app/lib/hooks/use-activities-query";
import { resolveRenderableMedia } from "@dvnt/app/lib/media/resolve-renderable";
import { useActivityStore } from "@dvnt/app/lib/stores/activity-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import {
  createCoOrgInviteStore,
  createEventInviteAcceptStore,
  createThumbErrorStore,
  type CoOrgInviteState,
  type EventInviteAcceptState,
  type ThumbErrorState,
} from "./activity-row-stores";
import { useFollow } from "@dvnt/app/lib/hooks/use-follow";
import { useBootstrapNotifications } from "@dvnt/app/lib/hooks/use-bootstrap-notifications";
import { PendingCohostInvites } from "@dvnt/app/features/sneaky-lynk";
import { notificationsApiClient } from "@dvnt/app/lib/api/notifications";
import { useBadges } from "@dvnt/app/lib/hooks/use-notifications-query";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { usersApi } from "@dvnt/app/lib/api/users";
import { roomInviteActivityText } from "@dvnt/app/lib/events/event-lynk";
import { eventsApi } from "@dvnt/app/lib/api/events";
import * as privileged from "@dvnt/app/lib/api/privileged";
import {
  isTicketActivityType,
  ticketActivityCopy,
  ticketActivityRoute,
} from "@dvnt/app/lib/activity/ticket-activity";
import { color, semantic } from "@dvnt/app/lib/theme";

const TABS = [
  "All",
  "Follows",
  "Likes",
  "Comments",
  "Mentions",
  "Tickets",
  "Liked",
] as const;
type TabType = (typeof TABS)[number];

// ── Tab state in zustand (never useState — project rule) ─────────────────────
interface ActivityTabState {
  activeTab: TabType;
  setActiveTab: (tab: TabType) => void;
}
const useActivityTabStore = create<ActivityTabState>((set) => ({
  activeTab: "All",
  setActiveTab: (activeTab) => set({ activeTab }),
}));

// ── Per-row mark-all-read busy + per-username follow pending (zustand) ───────
interface ActivityUIState {
  isMarkingAllRead: boolean;
  setIsMarkingAllRead: (v: boolean) => void;
  pendingFollows: Set<string>;
  addPending: (username: string) => void;
  removePending: (username: string) => void;
}
const useActivityUIStore = create<ActivityUIState>((set) => ({
  isMarkingAllRead: false,
  setIsMarkingAllRead: (isMarkingAllRead) => set({ isMarkingAllRead }),
  pendingFollows: new Set<string>(),
  addPending: (username) =>
    set((s) => ({ pendingFollows: new Set(s.pendingFollows).add(username) })),
  removePending: (username) =>
    set((s) => {
      const next = new Set(s.pendingFollows);
      next.delete(username);
      return { pendingFollows: next };
    }),
}));

const CDN_URL =
  process.env.NEXT_PUBLIC_BUNNY_CDN_URL ||
  process.env.EXPO_PUBLIC_BUNNY_CDN_URL ||
  "https://dvnt.b-cdn.net";

function avatarUrl(avatar?: string): string {
  if (!avatar) return "/dvnt-email-glyph.png";
  if (avatar.startsWith("http")) return avatar;
  return `${CDN_URL}/${avatar}`;
}

// A post thumbnail that never shows the browser's broken-image glyph. Routed
// through resolveRenderableMedia (the single render-side resolver) so the same
// MIME→ext→type detection, the "poster is never a video URL" guarantee, and the
// HEIC/QuickTime browser-unsupported handling apply here instead of a local
// regex. The activity feed only carries a bare URL string (activity.post
// .thumbnail), so the resolver decides purely from the URL — which still
// rescues the ~97 HEIC/.mov Live-Photo rows that the old regex rendered into a
// dead <img>/<video>. Decodable mp4/webm still frame-grab their first frame via
// <video>; HLS and browser-unsupported formats fall back to the placeholder.
function PostThumb({ src, className }: { src: string; className: string }) {
  const thumbRef = useRef<StoreApi<ThumbErrorState> | null>(null);
  if (thumbRef.current === null) thumbRef.current = createThumbErrorStore();
  const errored = useStore(thumbRef.current, (s) => s.errored);
  const setErrored = useStore(thumbRef.current, (s) => s.markErrored);
  const media = resolveRenderableMedia({ url: src });

  const placeholder = (
    <span className={`flex items-center justify-center bg-white/8 ${className}`}>
      <ImageOff size={18} color="#ffffff55" />
    </span>
  );

  if (!src || errored || media.reason === "no_source") return placeholder;

  if (media.kind === "video") {
    // Browser-undecodable (QuickTime/.mov) or HLS-only → honest placeholder,
    // never a spinner on a source Chrome/Firefox/Edge can't paint.
    const canFrameGrab =
      !media.browserUnsupported &&
      !!media.videoUrl &&
      !/\.m3u8(\?|$)/i.test(media.videoUrl);
    if (!canFrameGrab) return placeholder;
    return (
      <video
        src={`${media.videoUrl}#t=0.1`}
        muted
        playsInline
        preload="metadata"
        tabIndex={-1}
        className={className}
        onError={setErrored}
      />
    );
  }

  // Image. posterUrl is guaranteed safe for <img> and is null for HEIC/HEIF.
  if (media.browserUnsupported || !media.posterUrl) return placeholder;
  // eslint-disable-next-line @next/next/no-img-element
  return (
    <img
      src={media.posterUrl}
      alt=""
      className={className}
      onError={setErrored}
    />
  );
}

// ── Web route helpers (clean web routes, NOT native (protected) groups) ──────
export function webRouteForActivity(activity: Activity): string {
  const { type, entityType, entityId, post, postId, event, user } = activity;
  if (type === "follow_request") return "/settings/privacy#follow-requests";
  const cohostRoute = cohostActivityRoute(type, "web");
  if (cohostRoute) return cohostRoute;
  const detailPostId = (entityType === "post" ? entityId : undefined) || post?.id || postId;

  // Promoter taps land on the promoter dashboard, not the public event
  // page — must run before the generic entityType "event" branch below.
  if (type === "event_promoter_added" && entityId)
    return `/feed/events/${entityId}/promoter`;

  // Ticket rows open the pass or the transfer/claim screen (T04). Must run
  // before the generic entityType "event" branch, which comp and refund rows
  // would otherwise hit.
  const ticketRoute = ticketActivityRoute(
    { type, entityType, entityId, eventId: event?.id, payload: activity.payload },
    "web",
  );
  if (ticketRoute) return ticketRoute;

  const eventRoute = eventActivityRoute(activity, "web");
  if (eventRoute) return eventRoute;
  if (entityType === "room" && entityId) return `/sneaky-lynk/room/${entityId}`;

  switch (type) {
    case "like":
    case "comment":
    case "mention":
    case "tag":
      if (detailPostId)
        return `/feed/post/${encodeURIComponent(detailPostId)}`;
      return `/profile/${encodeURIComponent(user.username)}`;
    case "follow":
    case "follow_request_approved":
      return `/profile/${encodeURIComponent(user.username)}`;
    case "event_invite":
    case "event_update":
    case "event_co_organizer_invited":
    case "event_co_organizer_accepted":
    case "event_co_organizer_declined":
    case "event_co_organizer_revoked":
    case "event_cancelled":
    case "event_changed":
    case "event_broadcast":
    case "ticket_transfer_initiated":
    case "ticket_transfer_accepted":
    case "ticket_transfer_declined":
    case "ticket_transfer_cancelled":
    case "ticket_comped":
    case "ticket_refunded":
    case "ticket_claim_required":
    case "ticket_delivery_failed":
    case "ticket_voided":
    case "event_postponed":
    case "event_time_changed":
    case "event_venue_changed":
      if (event?.id || entityId) return `/feed/events/${encodeURIComponent(event?.id || entityId || "")}`;
      return `/feed/events`;
    case "room_invite":
    case "sneaky_lynk":
      if (entityId) return `/sneaky-lynk/room/${entityId}`;
      return `/messages`;
    // An announcement is not a link to anywhere; keep the reader put.
    case "system":
      return "";
    default:
      return `/profile/${encodeURIComponent(user.username)}`;
  }
}

function webRouteForLiked(item: LikedActivity): string {
  if (item.entityType === "event") return webEventDetailRoute(item.entityId);
  return `/feed/${encodeURIComponent(item.actor.username)}/post/${encodeURIComponent(item.entityId)}`;
}

function ActivityIcon({ type }: { type: Activity["type"] }) {
  switch (type) {
    case "like":
      return <Heart size={14} color={color.magenta} fill={color.magenta} />;
    case "comment":
      return <MessageCircle size={14} color="#3EA4E5" />;
    case "follow":
    case "follow_request":
    case "follow_request_approved":
      return <UserPlus size={14} color="#8A40CF" />;
    case "mention":
      return <AtSign size={14} color="#34A2DF" />;
    case "tag":
      return <UserPlus size={14} color={color.magenta} />;
    case "event_invite":
    case "event_update":
    case "event_co_organizer_invited":
    case "event_co_organizer_accepted":
    case "event_co_organizer_declined":
    case "event_co_organizer_revoked":
    case "event_cancelled":
    case "event_changed":
    case "event_broadcast":
    case "ticket_transfer_initiated":
    case "ticket_transfer_accepted":
    case "ticket_transfer_declined":
    case "ticket_transfer_cancelled":
    case "ticket_comped":
    case "ticket_refunded":
    case "ticket_claim_required":
    case "ticket_delivery_failed":
    case "ticket_voided":
    case "event_postponed":
    case "event_time_changed":
    case "event_venue_changed":
      return <Calendar size={14} color="#10B981" />;
    case "lynk_cohost_invited":
    case "lynk_cohost_accepted":
    case "lynk_cohost_declined":
    case "room_invite":
    case "sneaky_lynk":
      return <Radio size={14} color="#38BDF8" />;
    // Megaphone = the promoter screen's accent purple (#8A40CF).
    case "event_promoter_added":
      return <Megaphone size={14} color="#8A40CF" />;
    case "system":
      return <Megaphone size={14} color={color.magenta} />;
    default:
      return null;
  }
}

function getActivityText(activity: Activity): string {
  switch (activity.type) {
    // Stands alone — the row renders no actor for a system notice.
    case "system":
      return activity.payload?.title || "Announcement";
    case "like":
      return " liked your post.";
    case "comment":
      return activity.comment
        ? ` commented: "${activity.comment}"`
        : " commented on a post.";
    case "follow":
      return " started following you.";
    case "follow_request":
      return " requested to follow you.";
    case "follow_request_approved":
      return " accepted your follow request.";
    case "mention":
      return activity.comment
        ? ` mentioned you: "${activity.comment}"`
        : " mentioned you in a comment.";
    case "tag":
      return " tagged you in a post.";
    case "event_invite":
      return ` invited you to ${activity.event?.title || "an event"}.`;
    case "event_update":
      return ` updated ${activity.event?.title || "an event"}.`;
    case "event_co_organizer_invited":
      return ` invited you to staff ${activity.event?.title || "an event"}.`;
    case "event_co_organizer_accepted":
      return ` accepted your staff invite.`;
    case "event_co_organizer_declined":
      return ` declined your staff invite.`;
    case "event_co_organizer_revoked":
      return ` removed your staff access.`;
    case "event_cancelled":
      return ` cancelled ${activity.event?.title || "an event"} you have a ticket to.`;
    case "event_changed":
      return ` updated details for ${activity.event?.title || "your event"}.`;
    case "event_broadcast":
      return ` sent a message to attendees of ${activity.event?.title || "an event"}.`;
    case "event_promoter_added":
      return ` added you as a promoter for ${activity.event?.title || "an event"}.`;
    case "ticket_transfer_initiated":
      return ` sent you a ticket transfer. View your tickets.`;
    case "ticket_transfer_accepted":
      return ` accepted your ticket transfer.`;
    case "ticket_transfer_declined":
      return ` declined your ticket transfer. It's back in your wallet.`;
    case "ticket_transfer_cancelled":
      return ` cancelled the ticket transfer.`;
    case "ticket_comped":
      return ` comped you a ticket to ${activity.event?.title || "an event"}.`;
    case "ticket_refunded":
      return ` issued a refund for your ${activity.event?.title || "event"} ticket.`;
    case "ticket_claim_required":
    case "ticket_delivery_failed":
    case "ticket_voided":
    case "event_postponed":
    case "event_time_changed":
    case "event_venue_changed":
      return ticketActivityCopy(activity.type) || " updated your ticket.";
    case "room_invite":
      return roomInviteActivityText(
        activity.event?.title || activity.payload?.event_title,
      );
    case "lynk_cohost_invited":
      return " invited you to co-host a Lynk.";
    case "lynk_cohost_accepted":
      return " accepted your invitation to co-host a Lynk.";
    case "lynk_cohost_declined":
      return " declined your invitation to co-host a Lynk.";
    case "sneaky_lynk":
      return " invited you to a Sneaky Lynk.";
    default:
      return "";
  }
}

function getLikedDescriptor(item: LikedActivity): string {
  const username = item.actor.username || "someone";
  if (item.entityType === "event") return `You liked @${username}'s event.`;
  return `You liked @${username}'s post.`;
}

// ── New 4-action co-organizer invite buttons (privileged edge fn wrappers). ──
function CoOrgInviteActions({ inviteId }: { inviteId: string }) {
  const queryClient = useQueryClient();
  const showToast = useUIStore((s) => s.showToast);
  const inviteRef = useRef<StoreApi<CoOrgInviteState> | null>(null);
  if (inviteRef.current === null) inviteRef.current = createCoOrgInviteStore();
  const invite = inviteRef.current;
  const resolved = useStore(invite, (s) => s.resolved);
  const loading = useStore(invite, (s) => s.loading);

  const handle = async (action: "accept" | "decline") => {
    const viewerId = useAuthStore.getState().user?.id;
    if (!viewerId) return;
    if (invite.getState().loading || invite.getState().resolved) return;
    invite.getState().setLoading(action);
    try {
      const fn =
        action === "accept"
          ? privileged.acceptCoOrganizerInvite
          : privileged.declineCoOrganizerInvite;
      const res = await fn(inviteId);
      if ((res as any)?.error) throw new Error(String((res as any).error));
      if (action === "accept") {
        for (const queryKey of [
          activityKeys.list(viewerId), notificationKeys.list(viewerId), notificationKeys.badges(viewerId),
        ]) {
          void queryClient.invalidateQueries({ queryKey, exact: true }).catch(() => {});
        }
      }
      if (useAuthStore.getState().user?.id !== viewerId) return;
      invite.getState().setResolved(action === "accept" ? "accepted" : "declined");
      showToast("success", action === "accept" ? "Accepted" : "Declined", "");
    } catch (err: any) {
      if (useAuthStore.getState().user?.id !== viewerId) return;
      showToast(
        "error",
        action === "accept" ? "Couldn't accept" : "Couldn't decline",
        err?.message || "Try again.",
      );
    } finally {
      invite.getState().setLoading(null);
    }
  };

  if (resolved) {
    return (
      <span className="ml-3 rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/60">
        {resolved === "accepted" ? "Accepted" : "Declined"}
      </span>
    );
  }

  return (
    <span className="ml-3 flex gap-2">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handle("decline");
        }}
        disabled={!!loading}
        className="rounded-lg border border-white/15 px-3 py-2 text-xs font-semibold text-white/60 disabled:opacity-60"
      >
        {loading === "decline" ? "…" : "Decline"}
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handle("accept");
        }}
        disabled={!!loading}
        className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
      >
        {loading === "accept" ? "…" : "Accept"}
      </button>
    </span>
  );
}

// OLD co-organizer accept button (entityId = event_id, direct eventsApi call).
function EventInviteAcceptButton({ entityId }: { entityId: string }) {
  const showToast = useUIStore((s) => s.showToast);
  const inviteRef = useRef<StoreApi<EventInviteAcceptState> | null>(null);
  if (inviteRef.current === null) inviteRef.current = createEventInviteAcceptStore();
  const invite = inviteRef.current;
  const accepted = useStore(invite, (s) => s.accepted);
  const loading = useStore(invite, (s) => s.loading);

  const handleAccept = async () => {
    if (invite.getState().loading || invite.getState().accepted) return;
    invite.getState().setLoading(true);
    try {
      await eventsApi.acceptCoOrganizerInvite(entityId);
      invite.getState().setAccepted(true);
      showToast("success", "Accepted", "You're now a co-organizer!");
    } catch (err: any) {
      showToast("error", "Error", err?.message || "Failed to accept invite");
    } finally {
      invite.getState().setLoading(false);
    }
  };

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        handleAccept();
      }}
      disabled={loading || accepted}
      className={`ml-3 rounded-lg px-4 py-2 text-[13px] font-semibold ${
        accepted
          ? "border border-white/15 bg-transparent text-white/60"
          : "bg-emerald-600 text-white"
      } disabled:opacity-60`}
    >
      {accepted ? "Joined" : loading ? "..." : "Accept"}
    </button>
  );
}

export function ActivityRow({
  activity,
  isFollowed,
  isFollowPending,
  onActivityPress,
  onUserPress,
  onPostPress,
  onFollowBack,
}: {
  activity: Activity;
  isFollowed: boolean;
  isFollowPending: boolean;
  onActivityPress: (a: Activity) => void;
  onUserPress: (username: string, avatar?: string) => void;
  onPostPress: (postId: string) => void;
  onFollowBack: (a: Activity) => void;
}) {
  const postPreview = usePostPreviewLease(activity.post?.id, activity.post?.thumbnail);
  return (
    <div
      onClick={() => onActivityPress(activity)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onActivityPress(activity);
        }
      }}
      className={`flex items-center gap-3 border-b border-white/8 px-4 py-4 cursor-pointer active:bg-white/6 ${
        !activity.isRead ? "bg-info/10" : ""
      }`}
    >
      {activity.type === "system" ? (
        // No actor, so the icon IS the avatar — an avatar here would render a
        // placeholder for a person who does not exist.
        <span
          className="flex shrink-0 items-center justify-center rounded-xl bg-white/10"
          style={{ width: 44, height: 44 }}
        >
          <ActivityIcon type={activity.type} />
        </span>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onUserPress(activity.user.username, activity.user.avatar);
          }}
          className="relative shrink-0"
          style={{ width: 48, height: 48 }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={avatarUrl(activity.user.avatar)}
            alt={activity.user.username}
            className="h-11 w-11 rounded-xl object-cover bg-white/10"
          />
          <span className="absolute -bottom-0.5 -right-0.5 flex items-center justify-center rounded-full border-2 border-ink bg-[#18181b] p-1">
            <ActivityIcon type={activity.type} />
          </span>
        </button>
      )}

      <div className="min-w-0 flex-1">
        <p className="text-sm text-white line-clamp-2">
          {activity.type === "system" ? null : (
            <button
              type="button"
              className="font-semibold text-white"
              onClick={(e) => {
                e.stopPropagation();
                onUserPress(activity.user.username, activity.user.avatar);
              }}
            >
              {activitySenderLabel(activity)}
            </button>
          )}
          {getActivityText(activity)}
        </p>
        {(activity.type === "event_broadcast" ||
          activity.type === "system") &&
        activity.payload?.body ? (
          <p className="mt-1 text-sm text-white/85 line-clamp-3">
            “{activity.payload.body}”
          </p>
        ) : null}
        {activity.type === "event_changed" && activity.payload?.summary ? (
          <p className="mt-1 text-xs text-white/60 line-clamp-2">
            {activity.payload.summary}
          </p>
        ) : null}
        <p className="mt-0.5 text-xs text-white/50">{activity.timeAgo}</p>
      </div>

      {postPreview ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onActivityPress(activity);
          }}
          className="shrink-0"
        >
          <PostThumb
            src={postPreview}
            className="ml-3 h-12 w-12 rounded-lg object-cover bg-white/10"
          />
        </button>
      ) : null}

      {activity.type === "follow" ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onFollowBack(activity);
          }}
          disabled={isFollowPending}
          className={`ml-3 shrink-0 rounded-lg px-4 py-2 text-[13px] font-semibold ${
            isFollowed
              ? "border border-white/15 bg-transparent text-white/60"
              : "bg-[#3FDCFF] text-ink"
          } ${isFollowPending ? "opacity-50" : ""}`}
        >
          {isFollowed ? "Following" : "Follow"}
        </button>
      ) : null}

      {activity.type === "event_invite" && activity.entityId ? (
        <EventInviteAcceptButton entityId={activity.entityId} />
      ) : null}

      {activity.type === "event_co_organizer_invited" && activity.entityId ? (
        <CoOrgInviteActions inviteId={activity.entityId} />
      ) : null}
    </div>
  );
}

function LikedRow({
  item,
  onPress,
  onUserPress,
}: {
  item: LikedActivity;
  onPress: (item: LikedActivity) => void;
  onUserPress: (username: string, avatar?: string) => void;
}) {
  const isEvent = item.entityType === "event";
  const leasedPreview = usePostPreviewLease(isEvent ? undefined : item.entityId, item.previewImage);
  const preview = isEvent ? item.previewImage : leasedPreview;
  const accent = isEvent ? "#10B981" : color.magenta;
  const border = isEvent
    ? "border-emerald-500/20 bg-emerald-950/40"
    : "border-fuchsia-500/20 bg-fuchsia-950/30";
  const badge = isEvent
    ? "bg-emerald-500/16 text-emerald-200"
    : "bg-fuchsia-500/16 text-fuchsia-200";

  return (
    <div
      onClick={() => onPress(item)}
      role="button"
      className={`relative mx-4 mb-3 overflow-hidden rounded-3xl border p-4 cursor-pointer active:opacity-90 ${border}`}
    >
      <span
        className="absolute inset-x-0 top-0 h-[3px]"
        style={{ backgroundColor: accent }}
      />
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 pr-1">
          <div className="mb-3 flex items-center gap-2.5">
            <span
              className={`rounded-full px-2.5 py-1 text-[11px] font-bold tracking-wide ${badge}`}
            >
              {isEvent ? "EVENT" : "POST"}
            </span>
            <span className="text-xs font-semibold text-white/50">
              {item.timeAgo}
            </span>
          </div>
          <p className="text-[17px] font-bold leading-snug text-white line-clamp-2">
            {item.title}
          </p>
          <p className="mt-2 text-[13px] leading-5 text-white/70 line-clamp-2">
            {getLikedDescriptor(item)}
          </p>
          <div className="mt-4 flex items-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onUserPress(item.actor.username, item.actor.avatar);
              }}
              className="flex flex-1 items-center gap-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={avatarUrl(item.actor.avatar)}
                alt={item.actor.username}
                className="h-[30px] w-[30px] rounded-lg object-cover bg-white/10"
              />
              <span className="text-xs font-semibold text-white/90">
                @{item.actor.username}
              </span>
            </button>
            <span
              className="text-xs font-bold"
              style={{ color: isEvent ? "#A7F3D0" : "#F9A8FF" }}
            >
              Open
            </span>
          </div>
        </div>
        <div
          className="flex h-[104px] w-[82px] shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/8"
        >
          {preview ? (
            <PostThumb
              src={preview}
              className="h-full w-full object-cover"
            />
          ) : isEvent ? (
            <Calendar size={22} color={accent} />
          ) : (
            <Heart size={22} color={accent} fill={accent} />
          )}
        </div>
      </div>
    </div>
  );
}

export function ActivityScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const viewerId = useAuthStore((s) => s.user?.id) || "";
  const showToast = useUIStore((s) => s.showToast);
  useBootstrapNotifications();

  const activeTab = useActivityTabStore((s) => s.activeTab);
  const setActiveTab = useActivityTabStore((s) => s.setActiveTab);
  const isMarkingAllRead = useActivityUIStore((s) => s.isMarkingAllRead);
  const setIsMarkingAllRead = useActivityUIStore((s) => s.setIsMarkingAllRead);
  const pendingFollows = useActivityUIStore((s) => s.pendingFollows);
  const addPending = useActivityUIStore((s) => s.addPending);
  const removePending = useActivityUIStore((s) => s.removePending);

  // SACRED data hooks — identical to native.
  const { data: queryActivities, isLoading: queryLoading, isError: queryError, refetch, hasMore, loadingMore, loadMoreError, loadMore } =
    useActivitiesQuery();
  const { data: likedQueryActivities, isLoading: likedQueryLoading } =
    useLikedActivitiesQuery();

  const { markActivityAsRead } = useActivityStore();
  const followedUsers = useActivityStore((s) => s.followedUsers);
  const { mutate: followMutate } = useFollow();

  const activities: Activity[] = (queryActivities || []) as Activity[];
  const likedActivities: LikedActivity[] = (likedQueryActivities ||
    []) as LikedActivity[];

  const { data: notificationBadges } = useBadges();
  const unreadCount = notificationBadges?.unread ?? activities.filter((a) => !a.isRead).length;

  const tabCounts = useMemo(
    () => ({
      All: activities.length,
      Follows: activities.filter((a) =>
        ["follow", "follow_request", "follow_request_approved"].includes(a.type),
      ).length,
      Likes: activities.filter((a) => a.type === "like").length,
      Comments: activities.filter((a) => a.type === "comment").length,
      Mentions: activities.filter((a) => a.type === "mention").length,
      Tickets: activities.filter((a) => isTicketActivityType(a.type)).length,
      Liked: likedActivities.length,
    }),
    [activities, likedActivities],
  );

  // Realtime query refresh is owned by useActivitiesQuery on both platforms.

  const filteredActivities = useMemo(
    () =>
      activities
        .filter((activity) => {
          // Hide comment/like/mention/tag notifications for deleted posts.
          if (
            (activity.type === "comment" ||
              activity.type === "like" ||
              activity.type === "mention" ||
              activity.type === "tag") &&
            activity.entityType === "post" &&
            !activity.post
          ) {
            return false;
          }
          return true;
        })
        .filter((activity) => {
          if (activeTab === "All") return true;
          if (activeTab === "Follows")
            return ["follow", "follow_request", "follow_request_approved"].includes(activity.type);
          if (activeTab === "Likes") return activity.type === "like";
          if (activeTab === "Comments") return activity.type === "comment";
          if (activeTab === "Mentions") return activity.type === "mention";
          if (activeTab === "Tickets") return isTicketActivityType(activity.type);
          return true;
        }),
    [activities, activeTab],
  );

  const handleUserPress = (username: string) => {
    router.push(`/profile/${encodeURIComponent(username)}`);
  };

  const handlePostPress = (postId: string) => {
    if (!postId) return;
    // entityId-only — route to the post detail without a username segment.
    router.push(`/post/${encodeURIComponent(postId)}`);
  };

  const handleFollowBack = async (activity: Activity) => {
    const username = activity.user.username;
    if (!username || pendingFollows.has(username)) return;

    let targetUserId = activity.user.id;
    if (!targetUserId) {
      try {
        const profile = await usersApi.getProfileByUsername(username);
        targetUserId = profile?.id;
      } catch {
        // fall through to error toast below
      }
    }
    if (!targetUserId) {
      showToast(
        "error",
        "Couldn't follow user",
        "Please refresh notifications and try again.",
      );
      return;
    }

    const isCurrentlyFollowed =
      activity.user.viewerFollows ?? followedUsers.has(username);
    const action = isCurrentlyFollowed ? "unfollow" : "follow";
    addPending(username);
    followMutate(
      { userId: targetUserId, action, username },
      { onSettled: () => removePending(username) },
    );
  };

  const handleActivityPress = (activity: Activity) => {
    void markActivityRead(queryClient, viewerId, activity, markActivityAsRead,
      () => useAuthStore.getState().user?.id || "",
      () => showToast("error", "Couldn't mark read", "Check your connection and try again."));
    router.push(webRouteForActivity(activity));
  };

  const handleLikedPress = (item: LikedActivity) => {
    router.push(webRouteForLiked(item));
  };

  const handleMarkAllAsRead = async () => {
    if (activeTab === "Liked" || unreadCount === 0 || isMarkingAllRead) return;

    setIsMarkingAllRead(true);
    try {
      await markAllActivityRead(queryClient, viewerId,
        () => notificationsApiClient.markAllAsRead(),
        () => useAuthStore.getState().user?.id || "",
        () => showToast("error", "Couldn't mark all read", "Check your connection and try again."));
    } finally {
      setIsMarkingAllRead(false);
    }
  };

  // ── Virtualized lists (TanStack Virtual) ───────────────────────────────────
  const parentRef = useRef<HTMLDivElement>(null);
  const showLiked = activeTab === "Liked";
  const rowCount = showLiked ? likedActivities.length : filteredActivities.length;
  const virtualizer = useVirtualizer({
    count: rowCount,
    getScrollElement: () => parentRef.current,
    estimateSize: () => (showLiked ? 168 : 86),
    overscan: 8,
  });

  useEffect(() => {
    virtualizer.measure();
  }, [activeTab, rowCount, virtualizer]);

  const isInitialLoading =
    (showLiked ? likedQueryLoading : queryLoading) && rowCount === 0;
  const isEmpty = !isInitialLoading && rowCount === 0;

  return (
    <div className="min-h-[100dvh] bg-background text-white">
      {/* Sticky header */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-white/8 bg-background/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <Bell size={22} color={color.text} />
          <h1 className="text-[17px] font-semibold">Notifications</h1>
          {!showLiked && unreadCount > 0 ? (
            <span className="rounded-full bg-[#3FDCFF] px-2 py-0.5 text-xs font-semibold text-ink">
              {unreadCount}
            </span>
          ) : null}
        </div>

        {!showLiked && unreadCount > 0 ? (
          <button
            type="button"
            onClick={handleMarkAllAsRead}
            disabled={isMarkingAllRead}
            className="flex items-center gap-1 rounded-full bg-white/10 px-3 py-1.5 text-xs font-medium text-info disabled:opacity-45"
          >
            <CheckCheck size={14} color={semantic.info} />
            {isMarkingAllRead ? "Marking..." : "Mark all read"}
          </button>
        ) : null}
      </div>

      <main className="mx-auto w-full max-w-2xl px-4 py-4">
        {!showLiked && <FollowRequestsSetting />}
        {!showLiked && <PendingCohostInvites />}
        {queryError && activeTab !== "Liked" && (
          <div role="alert" className="mb-4 rounded-xl bg-white/10 p-3 text-sm">
            <span>Notifications couldn't refresh. Your saved activity is still available. </span>
            <button type="button" className="text-primary underline" onClick={() => void refetch()}>Retry</button>
          </div>
        )}
        {/* Tabs */}
        <nav
          className="mb-4 flex gap-2 overflow-x-auto rounded-2xl border border-white/15 bg-[#18181b]/85 px-2 py-2 no-scrollbar"
          aria-label="Activity filters"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab;
            const count = tabCounts[tab];
            return (
              <button
                key={tab}
                type="button"
                onClick={() => setActiveTab(tab)}
                className={`flex shrink-0 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-xs font-bold transition-colors ${
                  isActive
                    ? tab === "Liked"
                      ? "border-fuchsia-500/30 bg-fuchsia-500/14 text-fuchsia-200"
                      : "border-white/8 bg-white/10 text-white"
                    : `border-transparent bg-transparent ${
                        tab === "Liked" ? "text-fuchsia-300" : "text-white/60"
                      }`
                }`}
              >
                {tab}
                {count > 0 ? (
                  <span
                    className={`min-w-5 rounded-[10px] px-1.5 py-0.5 text-center text-[11px] font-bold ${
                      isActive ? "bg-white/14 text-white" : "bg-white/8 text-white/80"
                    }`}
                  >
                    {count > 99 ? "99+" : count}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Liked-tab info banner */}
        {showLiked ? (
          <div className="mb-4 flex items-start gap-3 rounded-2xl border border-fuchsia-500/18 bg-fuchsia-950/30 p-3.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fuchsia-500/16">
              <Heart size={18} color={color.magenta} fill={color.magenta} />
            </span>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-white">
                Your liked trail
              </p>
              <p className="mt-1 text-[13px] leading-5 text-white/60">
                Every post and event you like stays here as a private history.
                Mark all read never touches this tab.
              </p>
            </div>
          </div>
        ) : null}

        {isInitialLoading ? (
          <div className="flex flex-col items-center justify-center py-24">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-cyan-500" />
            <p className="mt-4 text-sm text-white/60">
              {showLiked ? "Loading your likes..." : "Loading notifications..."}
            </p>
          </div>
        ) : isEmpty ? (
          <div className="flex flex-col items-center justify-center px-8 py-20 text-center">
            {showLiked ? (
              <Heart size={48} color="#F472F8" fill="#F472F8" />
            ) : (
              <BellOff size={48} color="#71717a" />
            )}
            <p className="mt-4 text-lg font-semibold text-white">
              {showLiked ? "Nothing liked yet" : "No notifications yet"}
            </p>
            <p className="mt-1 text-sm text-white/60">
              {showLiked
                ? "Likes start building here the moment you tap them, and they stay here."
                : "When someone likes, comments, or follows you, you'll see it here"}
            </p>
          </div>
        ) : (
          <div
            ref={parentRef}
            className="overflow-y-auto"
            style={{ maxHeight: "calc(100dvh - 220px)" }}
          >
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                if (showLiked) {
                  const liked = likedActivities[item.index];
                  if (!liked) return null;
                  return (
                    <div
                      key={liked.id}
                      data-index={item.index}
                      ref={virtualizer.measureElement}
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 0,
                        width: "100%",
                        transform: `translateY(${item.start}px)`,
                      }}
                    >
                      <LikedRow
                        item={liked}
                        onPress={handleLikedPress}
                        onUserPress={handleUserPress}
                      />
                    </div>
                  );
                }
                const activity = filteredActivities[item.index];
                if (!activity) return null;
                const isFollowed =
                  activity.user.viewerFollows ??
                  followedUsers.has(activity.user.username);
                return (
                  <div
                    key={activity.id}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${item.start}px)`,
                    }}
                  >
                    <ActivityRow
                      activity={activity}
                      isFollowed={isFollowed}
                      isFollowPending={pendingFollows.has(
                        activity.user.username,
                      )}
                      onActivityPress={handleActivityPress}
                      onUserPress={handleUserPress}
                      onPostPress={handlePostPress}
                      onFollowBack={handleFollowBack}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {activeTab !== "Liked" && hasMore && (
          <div className="flex justify-center py-5">
            <button type="button" onClick={() => void loadMore()} disabled={loadingMore}
              className="rounded-full px-5 py-2 bg-white/10 text-primary disabled:opacity-50">
              {loadingMore ? "Loading…" : loadMoreError ? "Retry loading older notifications" : "Load older notifications"}
            </button>
          </div>
        )}
      </main>
    </div>
  );
}

export default ActivityScreen;

