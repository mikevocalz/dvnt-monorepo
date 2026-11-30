import { getFollowIdentity, assertFollowIdentity } from "@dvnt/app/lib/auth/follow-identity";
import { getOwnFollowRelationships } from "@dvnt/app/lib/api/follow-relationships";
import { notificationSemanticType } from "../activity/notification-semantic-type";
import type { ActivityCursor } from "../activity/activity-history";
import { supabase } from "../supabase/client";
import { DB } from "../supabase/db-map";
import { getCurrentUserIdSync } from "./auth-helper";
import { requireBetterAuthToken } from "../auth/identity";
import { requireNotificationAccess } from "./notification-access";

// Type exports for activity-store compatibility
export type NotificationType =
  | "like"
  | "comment"
  | "follow"
  | "follow_request"
  | "follow_request_approved"
  | "mention"
  | "tag"
  | "event_invite"
  | "event_update"
  | "message"
  | "room_invite"
  | "lynk_cohost_invited"
  | "lynk_cohost_accepted"
  | "lynk_cohost_declined"
  | "sneaky_lynk";

export interface Notification {
  id: string;
  type: NotificationType;
  message: string;
  read: boolean;
  readAt?: string;
  createdAt: string;
  content?: string;
  entityType?: string;
  entityId?: string;
  sender?: {
    id: string;
    username: string;
    displayName?: string;
    avatar: string;
    viewerFollows?: boolean;
  } | null;
  actor?: {
    id: string;
    username: string;
    displayName?: string;
    avatar: string;
    viewerFollows?: boolean;
  } | null;
  post?: {
    id: string;
    thumbnail?: string;
  } | null;
  event?: {
    id: string;
    title?: string;
    /** Cover, else an image flyer — resolved from the row already fetched. */
    imageURL?: string;
    /** `events.dominant_color`, raw. Normalized at the point of use. */
    dominantHex?: string;
  } | null;
  postId: string | null;
  commentId: string | null;
  /** Inline activity payload (e.g. broadcast body, change summary). */
  payload?: {
    event_id?: string | number;
    eventId?: string | number;
    title?: string;
    body?: string;
    summary?: string;
    changes?: string[];
    /** Specific pass for ticket rows, when the emitter sends one. */
    ticket_id?: string;
    /** room_invite: the event the Lynk belongs to (event-lynk-invite). */
    event_title?: string | null;
  } | null;
}

interface NotificationCommentContext {
  commentId: string;
  postId: string;
  content?: string;
}

export interface LikedActivityRecord {
  id: string;
  entityType: "post" | "event";
  entityId: string;
  createdAt: string;
  title: string;
  previewImage?: string;
  videoUrl?: string;
  actor: {
    id: string;
    username: string;
    avatar: string;
  };
}

function parseJsonbArray(
  value: unknown,
): Array<Record<string, unknown> | string> {
  if (Array.isArray(value)) {
    return value as Array<Record<string, unknown> | string>;
  }

  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  return [];
}

function resolveEventImage(event: Record<string, unknown>): string {
  const coverImageUrl =
    typeof event.cover_image_url === "string" ? event.cover_image_url : "";
  if (coverImageUrl) return coverImageUrl;

  // flyer_image_url is the primary artwork for most events and was not being
  // consulted here, so notification/liked-activity thumbnails came back empty
  // for them. Skipped when it points at a video — this value feeds an <img>.
  const flyerImageUrl =
    typeof event.flyer_image_url === "string" ? event.flyer_image_url : "";
  if (flyerImageUrl && !/\.(mp4|mov|m4v|webm|avi)(\?|#|$)/i.test(flyerImageUrl)) {
    return flyerImageUrl;
  }

  const images = parseJsonbArray(event.images);
  for (const image of images) {
    if (typeof image === "string" && image.trim()) return image.trim();
    if (
      image &&
      typeof image === "object" &&
      typeof image.url === "string" &&
      image.url.trim()
    ) {
      return image.url.trim();
    }
  }

  return "";
}

function truncateLikedTitle(
  value: unknown,
  maxLength: number,
  fallback: string,
): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text) return fallback;
  if (text.length <= maxLength) return text;
  return `${text.slice(0, maxLength - 1).trimEnd()}...`;
}

async function getLikedActivityDirect(limit: number): Promise<{
  docs: LikedActivityRecord[];
  totalDocs: number;
}> {
  const userId = getCurrentUserIdSync();
  if (!userId) return { docs: [], totalDocs: 0 };

  const [
    { data: postLikes, error: postLikesError },
    { data: eventLikes, error: eventLikesError },
  ] = await Promise.all([
    supabase
      .from(DB.likes.table)
      .select(`${DB.likes.id}, ${DB.likes.postId}, ${DB.likes.createdAt}`)
      .eq(DB.likes.userId, userId)
      .order(DB.likes.createdAt, { ascending: false })
      .limit(limit),
    supabase
      .from(DB.eventLikes.table)
      .select(
        `${DB.eventLikes.id}, ${DB.eventLikes.eventId}, ${DB.eventLikes.createdAt}`,
      )
      .eq(DB.eventLikes.userId, userId)
      .order(DB.eventLikes.createdAt, { ascending: false })
      .limit(limit),
  ]);

  if (postLikesError || eventLikesError) {
    console.error("[Notifications] getLikedActivity direct query error:", {
      postLikesError,
      eventLikesError,
    });
    return { docs: [], totalDocs: 0 };
  }

  const postIds = [
    ...new Set(
      (postLikes || [])
        .map((row: any) => Number(row[DB.likes.postId]))
        .filter(Number.isFinite),
    ),
  ];
  const eventIds = [
    ...new Set(
      (eventLikes || [])
        .map((row: any) => Number(row[DB.eventLikes.eventId]))
        .filter(Number.isFinite),
    ),
  ];

  const [
    { data: posts, error: postsError },
    { data: postMedia, error: postMediaError },
    { data: events, error: eventsError },
  ] = await Promise.all([
    postIds.length > 0
      ? supabase
          .from(DB.posts.table)
          .select(`${DB.posts.id}, ${DB.posts.authorId}, ${DB.posts.content}`)
          .in(DB.posts.id, postIds)
      : Promise.resolve({ data: [], error: null }),
    postIds.length > 0
      ? supabase
          .from(DB.postsMedia.table)
          .select(
            `${DB.postsMedia.parentId}, ${DB.postsMedia.type}, ${DB.postsMedia.url}, ${DB.postsMedia.order}`,
          )
          .in(DB.postsMedia.parentId, postIds)
          .order(DB.postsMedia.order, { ascending: true })
      : Promise.resolve({ data: [], error: null }),
    eventIds.length > 0
      ? supabase
          .from(DB.events.table)
          .select(
            `${DB.events.id}, ${DB.events.title}, ${DB.events.hostId}, ${DB.events.coverImageUrl}, ${DB.events.images}`,
          )
          .in(DB.events.id, eventIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (postsError || postMediaError || eventsError) {
    console.error("[Notifications] getLikedActivity direct entity error:", {
      postsError,
      postMediaError,
      eventsError,
    });
    return { docs: [], totalDocs: 0 };
  }

  const postAuthorIds = [
    ...new Set(
      (posts || []).map((row: any) => row[DB.posts.authorId]).filter(Boolean),
    ),
  ];
  const hostRefs = [
    ...new Set(
      (events || []).map((row: any) => row[DB.events.hostId]).filter(Boolean),
    ),
  ];
  const authHostIds = hostRefs
    .map((value) => String(value))
    .filter((value) => !/^\d+$/.test(value));
  const numericHostIds = hostRefs
    .map((value) => String(value))
    .filter((value) => /^\d+$/.test(value))
    .map((value) => Number(value));

  const [
    { data: authors, error: authorsError },
    { data: hostsByAuthIdRows, error: hostsByAuthIdError },
    { data: hostsByNumericIdRows, error: hostsByNumericIdError },
  ] = await Promise.all([
    postAuthorIds.length > 0
      ? supabase
          .from(DB.users.table)
          .select(
            `${DB.users.id}, ${DB.users.username}, avatar:${DB.users.avatarId}(url)`,
          )
          .in(DB.users.id, postAuthorIds)
      : Promise.resolve({ data: [], error: null }),
    authHostIds.length > 0
      ? supabase
          .from(DB.users.table)
          .select(
            `${DB.users.id}, ${DB.users.authId}, ${DB.users.username}, avatar:${DB.users.avatarId}(url)`,
          )
          .in(DB.users.authId, authHostIds)
      : Promise.resolve({ data: [], error: null }),
    numericHostIds.length > 0
      ? supabase
          .from(DB.users.table)
          .select(
            `${DB.users.id}, ${DB.users.authId}, ${DB.users.username}, avatar:${DB.users.avatarId}(url)`,
          )
          .in(DB.users.id, numericHostIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (authorsError || hostsByAuthIdError || hostsByNumericIdError) {
    console.error("[Notifications] getLikedActivity direct user error:", {
      authorsError,
      hostsByAuthIdError,
      hostsByNumericIdError,
    });
    return { docs: [], totalDocs: 0 };
  }

  const postMediaMap = new Map<string, string>(); // parentId → thumbnail/image URL
  const postVideoMap = new Map<string, string>(); // parentId → video URL (for on-device thumbnail gen)
  for (const media of postMedia || []) {
    const parentId = String((media as any)[DB.postsMedia.parentId]);
    const mediaType = (media as any)[DB.postsMedia.type];
    const mediaUrl = (media as any)[DB.postsMedia.url] || "";

    if (mediaType === "thumbnail") {
      // backfill-thumbnails stores video URLs with type="thumbnail" as placeholders.
      // Detect these and route to postVideoMap so VideoThumbnailImage handles them;
      // otherwise store as a real image previewImage.
      const looksLikeVideo = /\.(mp4|mov|webm|mkv|avi)(\?|$)/i.test(mediaUrl);
      if (looksLikeVideo) {
        if (!postVideoMap.has(parentId)) postVideoMap.set(parentId, mediaUrl);
      } else {
        postMediaMap.set(parentId, mediaUrl);
      }
      continue;
    }

    if (mediaType === "video") {
      // Store video URL so VideoThumbnailImage can generate on-device thumbnail
      if (!postVideoMap.has(parentId)) postVideoMap.set(parentId, mediaUrl);
      continue;
    }

    if (!postMediaMap.has(parentId)) {
      postMediaMap.set(parentId, mediaUrl);
    }
  }

  const authorsById = new Map(
    (authors || []).map((author: any) => [
      String(author[DB.users.id]),
      {
        id: String(author[DB.users.id]),
        username: author[DB.users.username] || "user",
        avatar: author.avatar?.url || "",
      } satisfies LikedActivityRecord["actor"],
    ]),
  );

  const hostsByRef = new Map<string, LikedActivityRecord["actor"]>();
  for (const host of [
    ...(hostsByAuthIdRows || []),
    ...(hostsByNumericIdRows || []),
  ] as any[]) {
    const dto = {
      id: String(host[DB.users.id] || ""),
      username: host[DB.users.username] || "host",
      avatar: host.avatar?.url || "",
    } satisfies LikedActivityRecord["actor"];

    if (host[DB.users.authId]) {
      hostsByRef.set(String(host[DB.users.authId]), dto);
    }
    if (host[DB.users.id] != null) {
      hostsByRef.set(String(host[DB.users.id]), dto);
    }
  }

  const postsById = new Map(
    (posts || []).map((post: any) => [String(post[DB.posts.id]), post]),
  );
  const eventsById = new Map(
    (events || []).map((event: any) => [String(event[DB.events.id]), event]),
  );

  const items: LikedActivityRecord[] = [
    ...(postLikes || []).map((row: any) => {
      const entityId = String(row[DB.likes.postId]);
      const post = postsById.get(entityId);
      const actor = (post &&
        authorsById.get(String(post[DB.posts.authorId]))) || {
        id: "",
        username: "user",
        avatar: "",
      };

      return {
        id: `post-like-${row[DB.likes.id] || `${entityId}-${row[DB.likes.createdAt]}`}`,
        entityType: "post",
        entityId,
        createdAt: row[DB.likes.createdAt] || new Date().toISOString(),
        title: truncateLikedTitle(
          post?.[DB.posts.content],
          96,
          "A post you liked",
        ),
        previewImage: postMediaMap.get(entityId) || "",
        videoUrl: postVideoMap.get(entityId) || "",
        actor,
      } satisfies LikedActivityRecord;
    }),
    ...(eventLikes || []).map((row: any) => {
      const entityId = String(row[DB.eventLikes.eventId]);
      const event = eventsById.get(entityId);
      const actor = (event &&
        hostsByRef.get(String(event[DB.events.hostId]))) || {
        id: "",
        username: "host",
        avatar: "",
      };

      return {
        id: `event-like-${row[DB.eventLikes.id] || `${entityId}-${row[DB.eventLikes.createdAt]}`}`,
        entityType: "event",
        entityId,
        createdAt: row[DB.eventLikes.createdAt] || new Date().toISOString(),
        title: truncateLikedTitle(
          event?.[DB.events.title],
          96,
          "An event you liked",
        ),
        previewImage: event
          ? resolveEventImage(event as Record<string, unknown>)
          : "",
        actor,
      } satisfies LikedActivityRecord;
    }),
  ]
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    )
    .slice(0, limit);

  return {
    docs: items,
    totalDocs: items.length,
  };
}

// ─── Editorial notification guardrails ───────────────────────────────
//
// Editorial notifications are capped at two per member per day across the
// whole editorial network, on top of the member's existing notification
// preferences and their per-account toggles. Cosmic editorial is stricter:
// it only reaches a member whose opt-in zodiac sign matches the sign the
// notification targets, and at most once per day. These helpers are pure so
// the server send path and the client preview path share one contract.

/** Network-wide cap on editorial notifications per member per day. */
export const EDITORIAL_DAILY_NETWORK_CAP = 2;

/** Cosmic editorial cap per member per day, inside the network cap. */
export const COSMIC_EDITORIAL_DAILY_CAP = 1;

/**
 * Structural shape of the notification preferences the editorial decision
 * reads. Matches the editorial fields of NotificationPrefs in
 * lib/hooks/use-user-settings; duplicated structurally here so this API
 * module never imports a React hook module.
 */
export interface EditorialNotificationPreferenceShape {
  pauseAll?: unknown;
  editorial?: unknown;
  editorialAccounts?: unknown;
}

export interface EditorialNotificationSendInput {
  /** Stored preference blob for the receiving member, or its editorial slice. */
  prefs?: EditorialNotificationPreferenceShape | null;
  /** The editorial account the notification comes from. */
  accountId: string | number | null | undefined;
  /** Editorial channel, e.g. "cosmic". Case-insensitive. */
  channel?: string | null;
  /** The zodiac sign this notification targets, when sign-specific. */
  notificationSign?: string | null;
  /** The receiving member's opt-in zodiac sign, null when never chosen. */
  recipientSign?: string | null;
  /** Editorial notifications already sent to this member today, network-wide. */
  editorialSentToday: number;
  /** Cosmic editorial notifications already sent to this member today. */
  cosmicSentToday?: number;
}

export type EditorialSendRejection =
  | "pause_all"
  | "editorial_master_off"
  | "editorial_account_muted"
  | "editorial_daily_cap"
  | "cosmic_recipient_sign_missing"
  | "cosmic_sign_mismatch"
  | "cosmic_daily_cap";

export interface EditorialSendDecision {
  allowed: boolean;
  reason: EditorialSendRejection | "allowed";
}

function normalizedChannel(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function normalizedSign(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function nonNegativeCount(value: unknown): number {
  const count = Number(value);
  return Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
}

/**
 * Per-account toggle lookup with safe coercion. Missing or malformed stored
 * values mean the account is not muted; only an explicit false mutes it.
 */
export function isEditorialAccountMuted(
  prefs: EditorialNotificationPreferenceShape | null | undefined,
  accountId: string | number | null | undefined,
): boolean {
  const accounts = prefs?.editorialAccounts;
  if (accountId === null || accountId === undefined) return false;
  if (!accounts || typeof accounts !== "object" || Array.isArray(accounts)) {
    return false;
  }
  return (accounts as Record<string, unknown>)[String(accountId)] === false;
}

/**
 * Master editorial toggle with a safe default. Editorial notifications are
 * on unless the member turned them off; malformed stored values fall back
 * to the default rather than crashing the send path.
 */
export function isEditorialMasterEnabled(
  prefs: EditorialNotificationPreferenceShape | null | undefined,
): boolean {
  return prefs?.editorial !== false;
}

/**
 * Decide whether an editorial notification may send to one member right
 * now. Pure: every input is a value, so the server send path and tests
 * share the exact contract without a push client or a mock server.
 */
export function editorialSendDecision(
  input: EditorialNotificationSendInput,
): EditorialSendDecision {
  const prefs = input.prefs;
  if (prefs?.pauseAll === true) return { allowed: false, reason: "pause_all" };
  if (!isEditorialMasterEnabled(prefs)) {
    return { allowed: false, reason: "editorial_master_off" };
  }
  if (isEditorialAccountMuted(prefs, input.accountId)) {
    return { allowed: false, reason: "editorial_account_muted" };
  }
  if (nonNegativeCount(input.editorialSentToday) >= EDITORIAL_DAILY_NETWORK_CAP) {
    return { allowed: false, reason: "editorial_daily_cap" };
  }

  const channel = normalizedChannel(input.channel);
  const notificationSign = normalizedSign(input.notificationSign);
  const isCosmic =
    channel === "cosmic" || channel === "astrology" || notificationSign !== null;
  if (isCosmic) {
    const recipientSign = normalizedSign(input.recipientSign);
    if (!recipientSign) {
      return { allowed: false, reason: "cosmic_recipient_sign_missing" };
    }
    if (notificationSign && recipientSign !== notificationSign) {
      return { allowed: false, reason: "cosmic_sign_mismatch" };
    }
    if (nonNegativeCount(input.cosmicSentToday) >= COSMIC_EDITORIAL_DAILY_CAP) {
      return { allowed: false, reason: "cosmic_daily_cap" };
    }
  }

  return { allowed: true, reason: "allowed" };
}

/** Boolean convenience over editorialSendDecision for call sites. */
export function canSendEditorialNotification(
  input: EditorialNotificationSendInput,
): boolean {
  return editorialSendDecision(input).allowed;
}

export const notificationsApi = {
  /**
   * Get notifications for current user
   * DB schema: recipient_id (int), actor_id (int) → users(id), type enum, entity_type enum, entity_id varchar, read_at timestamp
   */
  async getNotifications(limit: number = 50, cursor?: ActivityCursor) {
    try {
      const followIdentity = getFollowIdentity();
      assertFollowIdentity(followIdentity);
      const access = await requireNotificationAccess();
      const { userId } = access;
      access.assertCurrent();

      if (cursor && (!/^[1-9]\d*$/.test(cursor.id) || !Number.isSafeInteger(Number(cursor.id)) ||
        !/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(cursor.createdAt) || !Number.isFinite(Date.parse(cursor.createdAt)))) {
        throw new Error("Invalid activity cursor");
      }
      let pageQuery = supabase
        .from("notifications")
        .select(
          `
          id,
          type,
          entity_type,
          entity_id,
          entity_payload,
          actor_id,
          read_at,
          created_at,
          actor:actor_id(
            id,
            username,
            first_name,
            last_name,
            avatar:avatar_id(url)
          )
        `,
          { count: "exact" },
        )
        .eq("recipient_id", userId)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(limit)
        .setHeader("x-dvnt-bridge-epoch", access.requestEpoch);
      if (cursor) pageQuery = pageQuery.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
      const { data, error, count } = await pageQuery;
      access.assertCurrent();

      if (error) {
        console.error(
          "[Notifications] getNotifications error:",
          error.message,
          error.details,
          error.hint,
        );
        // A failed read is not an empty inbox — surface it so the query
        // retries and keeps the previous page instead of showing the calm
        // "No notifications yet" state over a network error.
        throw new Error(error.message || "notifications: fetch failed");
      }

      console.log(
        "[Notifications] Raw data count:",
        data?.length,
        "for userId:",
        userId,
      );
      if (data?.length) {
        console.log(
          "[Notifications] Types:",
          data.map((n: any) => n.type).join(", "),
        );
      }

      const rawNotifications = data || [];
      const isCommentActivity = (notification: any) =>
        notification.type === "comment" || notification.type === "mention";
      const commentContextByNotificationId: Record<
        string,
        NotificationCommentContext
      > = {};
      const directCommentContextById = new Map<
        string,
        NotificationCommentContext
      >();

      const directCommentIds = [
        ...new Set(
          rawNotifications
            .filter(
              (n: any) =>
                isCommentActivity(n) &&
                n.entity_type === "comment" &&
                n.entity_id,
            )
            .map((n: any) => parseInt(n.entity_id, 10))
            .filter((id: number) => !isNaN(id)),
        ),
      ];

      if (directCommentIds.length > 0) {
        const { data: commentRows } = await supabase
          .from("comments")
          .select("id, post_id, content")
          .in("id", directCommentIds);

        for (const row of commentRows || []) {
          const context = {
            commentId: String((row as any).id),
            postId: String((row as any).post_id),
            content: (row as any).content || undefined,
          } satisfies NotificationCommentContext;
          directCommentContextById.set(context.commentId, context);
        }
      }

      for (const notification of rawNotifications) {
        if (
          isCommentActivity(notification) &&
          notification.entity_type === "comment" &&
          notification.entity_id
        ) {
          const context = directCommentContextById.get(
            String(notification.entity_id),
          );
          if (context) {
            commentContextByNotificationId[String(notification.id)] = context;
          }
        }
      }

      // Legacy notifications only store the post id. Resolve them back to the
      // latest comment thread target so activity can open the routed comments UI.
      const commentNotifs = rawNotifications.filter(
        (n: any) =>
          isCommentActivity(n) &&
          n.entity_type !== "comment" &&
          n.entity_id &&
          n.actor_id,
      );
      const legacyCommentLookup: Record<string, NotificationCommentContext> =
        {};
      if (commentNotifs.length > 0) {
        for (const n of commentNotifs) {
          const key = `${n.actor_id}:${n.entity_id}`;
          if (legacyCommentLookup[key]) {
            commentContextByNotificationId[String(n.id)] =
              legacyCommentLookup[key];
            continue;
          }

          const { data: commentData } = await supabase
            .from("comments")
            .select("id, post_id, content")
            .eq("post_id", parseInt(n.entity_id, 10))
            .eq("author_id", n.actor_id)
            .order("created_at", { ascending: false })
            .limit(1)
            .single();

          if (!commentData) continue;

          const context = {
            commentId: String((commentData as any).id),
            postId: String((commentData as any).post_id),
            content: (commentData as any).content || undefined,
          } satisfies NotificationCommentContext;
          legacyCommentLookup[key] = context;
          commentContextByNotificationId[String(n.id)] = context;
        }
      }

      const postIds = rawNotifications
        .map((notification: any) => {
          if (notification.entity_type === "post" && notification.entity_id) {
            return parseInt(notification.entity_id, 10);
          }

          const context =
            commentContextByNotificationId[String(notification.id)];
          if (context?.postId) {
            return parseInt(context.postId, 10);
          }

          return NaN;
        })
        .filter((id: number) => !isNaN(id));

      let postMap: Record<string, { thumbnail: string }> = {};
      if (postIds.length > 0) {
        const uniquePostIds = [...new Set(postIds)];
        const { data: mediaRows } = await supabase
          .from("posts_media")
          .select("_parent_id, type, url")
          .in("_parent_id", uniquePostIds)
          .order("_order", { ascending: true });
        if (mediaRows) {
          for (const m of mediaRows as any[]) {
            const pid = String(m._parent_id);
            if (m.type === "thumbnail") {
              postMap[pid] = { thumbnail: m.url };
            } else if (!postMap[pid] && m.type !== "thumbnail") {
              postMap[pid] = { thumbnail: m.url };
            }
          }
        }
      }

      // Batch-fetch event titles for event-typed activity rows so the
      // feed can render "X cancelled Friday Night" instead of the
      // bare entity id. One query for every distinct event.
      const eventIds = [
        ...new Set(
          (data || [])
            .filter(
              (n: any) => n.entity_type === "event" && n.entity_id != null,
            )
            .map((n: any) => parseInt(String(n.entity_id), 10))
            .filter((id: number) => Number.isFinite(id) && id > 0),
        ),
      ];
      const eventMap = new Map<
        string,
        { title: string | null; cover: string | null; dominant: string | null }
      >();
      if (eventIds.length > 0) {
        const { data: eventRows } = await supabase
          .from("events")
          .select("id, title, cover_image_url, flyer_image_url, dominant_color")
          .in("id", eventIds);
        for (const e of eventRows || []) {
          // Most events keep their artwork in flyer_image_url, not
          // cover_image_url, so notification thumbnails were coming back null.
          // Video flyers are skipped — this feeds an <img>.
          const flyer = (e as any).flyer_image_url;
          const flyerIsImage =
            typeof flyer === "string" &&
            !!flyer &&
            !/\.(mp4|mov|m4v|webm|avi)(\?|#|$)/i.test(flyer);
          eventMap.set(String((e as any).id), {
            title: (e as any).title || null,
            cover:
              (e as any).cover_image_url ||
              (flyerIsImage ? flyer : null) ||
              null,
            // The watch paints this hex before any image request and is
            // finished at that point — see EventArt.swift. It is one extra
            // column on a select that already runs, not a second query.
            dominant: (e as any).dominant_color || null,
          });
        }
      }

      // Verified-session relationship read, independent of installed-client RLS transport.
      const actorIds = [
        ...new Set(
          (data || [])
            .map((n: any) => n.actor_id)
            .filter((id: any) => id != null),
        ),
      ];
      assertFollowIdentity(followIdentity);
      if (Number(followIdentity.viewerId) !== Number(userId)) throw new Error("Account changed");
      let viewerFollowsSet = new Set<number>();
      if (actorIds.length > 0) {
        for (let offset = 0; offset < actorIds.length; offset += 100) {
          const relationships = await getOwnFollowRelationships(actorIds.slice(offset, offset + 100).map(Number), followIdentity);
          relationships.filter(row => row.isFollowing).forEach(row => viewerFollowsSet.add(row.targetId));
        }
      }

      assertFollowIdentity(followIdentity);
      const docs = (data || []).map((n: any) => {
        const actorInfo = n.actor
          ? {
              id: String(n.actor.id),
              username: n.actor.username,
              displayName:
                [n.actor.first_name, n.actor.last_name]
                  .filter(Boolean)
                  .join(" ")
                  .trim() || n.actor.username,
              avatar: n.actor.avatar?.url || "",
              viewerFollows: viewerFollowsSet.has(n.actor_id),
            }
          : null;

        const entityId = n.entity_id || undefined;
        const commentContext = commentContextByNotificationId[String(n.id)];
        const resolvedPostId =
          n.entity_type === "post" && entityId
            ? entityId
            : commentContext?.postId || null;
        const postData = resolvedPostId
          ? {
              id: resolvedPostId,
              thumbnail: postMap[resolvedPostId]?.thumbnail || "",
            }
          : null;
        const commentContent = commentContext?.content || undefined;
        const commentId =
          n.entity_type === "comment" && entityId
            ? entityId
            : commentContext?.commentId || null;

        const eventInfo =
          n.entity_type === "event" && entityId
            ? eventMap.get(String(entityId))
            : undefined;

        return {
          id: String(n.id),
          type: notificationSemanticType(n.type, n.entity_payload) as NotificationType,
          message: "",
          read: !!n.read_at,
          readAt: n.read_at || undefined,
          createdAt: n.created_at,
          entityType: n.entity_type || undefined,
          entityId,
          content: commentContent,
          sender: actorInfo,
          actor: actorInfo,
          post: postData,
          postId: resolvedPostId,
          commentId,
          payload: n.entity_payload || null,
          event: eventInfo
            ? {
                id: String(entityId),
                title: eventInfo.title || undefined,
                imageURL: eventInfo.cover || undefined,
                dominantHex: eventInfo.dominant || undefined,
              }
            : null,
        };
      });

      access.assertCurrent();
      const last = rawNotifications[rawNotifications.length - 1];
      return { docs, totalDocs: count || 0, headCursor: rawNotifications[0]
        ? { createdAt: String(rawNotifications[0].created_at), id: String(rawNotifications[0].id) } : null,
        nextCursor: rawNotifications.length === limit && last
        ? { createdAt: String(last.created_at), id: String(last.id) } : null };
    } catch (error) {
      console.error("[Notifications] getNotifications error:", error);
      // Rethrow for the same reason as above — the caller decides how to show
      // a failure, and "empty" is the one answer that is never right here.
      throw error;
    }
  },

  /**
   * Get the current viewer's outgoing liked activity.
   * Aggregates liked posts and liked events via Edge Function.
   */
  async getLikedActivity(limit: number = 50) {
    try {
      try {
        const token = await requireBetterAuthToken();
        const { data, error } = await supabase.functions.invoke<{
          items?: LikedActivityRecord[];
          error?: string;
        }>("get-liked-activity", {
          body: { limit },
          headers: { Authorization: `Bearer ${token}` },
        });

        if (error) {
          throw error;
        }

        if (!data?.items) {
          if (data?.error) {
            throw new Error(data.error);
          }
          return { docs: [], totalDocs: 0 };
        }

        return {
          docs: data.items,
          totalDocs: data.items.length,
        };
      } catch (edgeError) {
        console.warn(
          "[Notifications] getLikedActivity falling back to direct query:",
          edgeError,
        );
        return getLikedActivityDirect(limit);
      }
    } catch (error) {
      console.error("[Notifications] getLikedActivity error:", error);
      return getLikedActivityDirect(limit);
    }
  },

  /**
   * Mark notification as read
   */
  async markAsRead(notificationId: string) {
    try {
      if (!/^[1-9]\d*$/.test(notificationId) || !Number.isSafeInteger(Number(notificationId))) {
        throw new Error("Invalid notification.");
      }
      const access = await requireNotificationAccess();
      access.assertCurrent();
      const { data, error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("id", Number(notificationId))
        .eq("recipient_id", access.userId)
        .select("id")
        .setHeader("x-dvnt-bridge-epoch", access.requestEpoch);

      access.assertCurrent();
      if (error) throw error;
      if (!data?.length) throw new Error("This notification is unavailable for your account.");
      return { success: true };
    } catch (error) {
      console.error("[Notifications] markAsRead error:", error);
      throw error;
    }
  },

  /**
   * Mark all notifications as read
   */
  async markAllAsRead() {
    try {
      const access = await requireNotificationAccess();
      const { userId } = access;
      access.assertCurrent();

      const { error } = await supabase
        .from("notifications")
        .update({ read_at: new Date().toISOString() })
        .eq("recipient_id", userId)
        .is("read_at", null)
        .setHeader("x-dvnt-bridge-epoch", access.requestEpoch);

      access.assertCurrent();

      if (error) throw error;
      return { success: true };
    } catch (error) {
      console.error("[Notifications] markAllAsRead error:", error);
      throw error;
    }
  },

  /**
   * Get notifications (alias for getNotifications)
   */
  async get(options: { limit?: number } = {}) {
    return this.getNotifications(options.limit || 50);
  },

  /**
   * Get notification badges/counts
   */
  async getBadges() {
    try {
      const access = await requireNotificationAccess();
      access.assertCurrent();
      const { count: unread, error } = await supabase
        .from("notifications")
        .select("*", { count: "exact", head: true })
        .eq("recipient_id", access.userId)
        .is("read_at", null)
        .setHeader("x-dvnt-bridge-epoch", access.requestEpoch);

      access.assertCurrent();
      if (error) throw error;
      if (unread == null) throw new Error("Could not load your notification count. Please try again.");
      return { unread, total: 0 };
    } catch (error) {
      console.error("[Notifications] getBadges error:", error);
      throw error;
    }
  },
};

// Alias for backward compatibility with activity-store
export const notificationsApiClient = {
  get: async (options: { limit?: number } = {}) =>
    notificationsApi.getNotifications(options.limit || 50),
  getNotifications: (limit?: number, cursor?: ActivityCursor) =>
    notificationsApi.getNotifications(limit || 50, cursor),
  getLikedActivity: (limit?: number) =>
    notificationsApi.getLikedActivity(limit || 50),
  markAsRead: (id: string) => notificationsApi.markAsRead(id),
  markAllAsRead: () => notificationsApi.markAllAsRead(),
  getBadges: () => notificationsApi.getBadges(),
  formatTimeAgo: (dateString: string): string => {
    if (!dateString) return "Just now";
    const date = new Date(dateString);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / (1000 * 60));
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 1) return "Just now";
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays === 1) return "Yesterday";
    return `${diffDays}d ago`;
  },
};
