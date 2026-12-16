/**
 * Room Comments API
 * Threaded Sneaky Lynk room chat: read, real-time subscription, and writes.
 *
 * Writes go through the lynk-room-comment edge function; clients have no
 * write privilege on room_comments and cannot read its author_id (migration
 * 20261003150300). Rows carry author_handle, resolved against the room roster
 * in comment-anonymity.ts.
 */

import { supabase } from "@dvnt/app/lib/supabase/client";
import { freshChannel } from "@dvnt/app/lib/supabase/realtime";
import { requireBetterAuthToken } from "@dvnt/app/lib/auth/identity";
import {
  bindRoomSnapshotChanges,
  createRoomSnapshotSync,
} from "./room-snapshot-sync";
import {
  isMemberHandle,
  resolveCommentAuthor,
  type RosterRow,
} from "./comment-anonymity";
import {
  COMMENT_WINDOW,
  createCommentFeed,
  toRoomComment,
  type CommentAuthors,
  type CommentRow,
  type CommentSnapshot,
} from "./comment-feed";

/** Columns a client may read. author_id is not granted. */
const COMMENT_COLUMNS =
  "id, room_id, author_handle, body, parent_id, root_id, depth, mentions, created_at";

// A confirmed local write can beat its realtime echo. Every subscription of
// the room applies it at once so no later emission shows the room without it.
type CommentFeed = ReturnType<typeof createCommentFeed>;
const roomFeeds = new Map<string, Set<CommentFeed>>();

// ── Types ────────────────────────────────────────────────────────────

export interface Mention {
  userId: string;
  username: string;
  /** Character offset in body where @mention starts */
  start: number;
  /** Character offset in body where @mention ends */
  end: number;
}

export interface RoomComment {
  id: number;
  roomId: string;
  /** The author's auth id when they are named or are the viewer, otherwise
   *  their `member:<id>` handle. Pass it as targetUserId to kick/ban. */
  authorId: string;
  body: string;
  parentId: number | null;
  rootId: number | null;
  depth: number;
  mentions: Mention[];
  createdAt: string;
  // Joined from users table
  author?: {
    username: string;
    displayName: string;
    avatar: string;
    isVerified: boolean;
    /** Anonymity is per-ROOM (video_room_members), not per-user. Carried on the
     *  author so every chat surface can resolve the label through
     *  lib/user-label instead of guessing from the name fields. */
    isAnonymous?: boolean;
    roomNickname?: string | null;
    roomAvatarPreset?: string | null;
    anonLabel?: string | null;
  };
  // Client-side only
  replies?: RoomComment[];
  isOptimistic?: boolean;
}

export type RoomCommentAuthor = NonNullable<RoomComment["author"]>;

// video_rooms.uuid -> id never changes, and lynk_room_roster checks the
// viewer's admission itself, so the lookup is paid once per room.
const roomNumericIds = new Map<string, number>();

async function roomNumericId(roomUuid: string): Promise<number> {
  const cached = roomNumericIds.get(roomUuid);
  if (cached !== undefined) return cached;
  const { data: room, error: roomError } = await supabase
    .from("video_rooms")
    .select("id")
    .eq("uuid", roomUuid)
    .maybeSingle();
  if (roomError) throw roomError;
  if (!room?.id) throw new Error("Room not found or access unavailable");
  const id: number = room.id;
  roomNumericIds.set(roomUuid, id);
  return id;
}

/** Roster for a room addressed by uuid (room_comments.room_id), or null. */
async function fetchRoomRoster(roomUuid: string): Promise<RosterRow[] | null> {
  const args = { p_room_id: await roomNumericId(roomUuid) };
  const appearanceRoster = await supabase.rpc("lynk_room_roster_with_appearance", args);
  const { data, error } = appearanceRoster.error?.code === "PGRST202"
    ? await supabase.rpc("lynk_room_roster", args)
    : appearanceRoster;
  if (error) throw error;
  return (data as RosterRow[] | null) ?? null;
}

function anonymousAuthor(anonLabel: string | null, appearance?: RosterRow): RoomCommentAuthor {
  const label = anonLabel || "Anonymous";
  return {
    username: label,
    displayName: label,
    avatar: "",
    isVerified: false,
    isAnonymous: true,
    roomNickname: appearance?.is_anonymous ? appearance.room_nickname : undefined,
    roomAvatarPreset: appearance?.is_anonymous ? appearance.room_avatar_preset : undefined,
    anonLabel,
  };
}

interface AuthorProfileRow {
  auth_id: string;
  username: string | null;
  first_name: string | null;
  avatar: { url: string | null } | null;
  verified: boolean | null;
}

/**
 * Who wrote each handle, as far as this viewer may know. Anonymity is per
 * ROOM (video_room_members.is_anonymous), and a handle only resolves against
 * this room's roster, so the roster is read fresh every time.
 */
async function fetchCommentAuthors(
  roomId: string,
  handles: string[],
): Promise<CommentAuthors> {
  const roster = await fetchRoomRoster(roomId);
  const resolved = handles.map(
    (handle) => [handle, resolveCommentAuthor(roster, handle)] as const,
  );
  const namedIds = resolved
    .map(([, who]) => who)
    .filter((who) => !who.isAnonymous && !isMemberHandle(who.authorId))
    .map((who) => who.authorId);

  const profiles = new Map<string, RoomCommentAuthor>();
  if (namedIds.length > 0) {
    const { data: users, error: usersError } = await supabase
      .from("users")
      .select("auth_id, username, first_name, avatar:avatar_id(url), verified")
      .in("auth_id", namedIds);
    if (usersError) throw usersError;
    for (const user of (users ?? []) as unknown as AuthorProfileRow[]) {
      profiles.set(user.auth_id, {
        username: user.username || "unknown",
        displayName: user.first_name || user.username || "unknown",
        avatar: user.avatar?.url || "",
        isVerified: user.verified || false,
        isAnonymous: false,
        anonLabel: null,
      });
    }
  }

  const namedAppearance = new Map(roster?.filter(row => !row.is_anonymous).map(row => [row.user_id, row]));
  const namedAuthor = (id: string): RoomCommentAuthor | undefined => {
    const profile = profiles.get(id);
    const appearance = namedAppearance.get(id);
    if (!profile && !appearance) return undefined;
    return {
      username: "", displayName: "", avatar: "", isVerified: false,
      ...profile,
      roomNickname: appearance?.room_nickname,
      roomAvatarPreset: appearance?.room_avatar_preset,
    };
  };
  return new Map(
    resolved.map(([handle, who]) => [
      handle,
      {
        authorId: who.authorId,
        author: who.isAnonymous
          ? anonymousAuthor(who.anonLabel, roster?.find((row) => handle === `member:${row.member_id}`))
          : namedAuthor(who.authorId),
      },
    ]),
  );
}

// ── Fetch comments for a room ────────────────────────────────────────

async function loadCommentSnapshot(roomId: string): Promise<CommentSnapshot> {
  const { data, error } = await supabase
    .from("room_comments")
    .select(COMMENT_COLUMNS)
    .eq("room_id", roomId)
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(COMMENT_WINDOW);

  if (error) throw error;
  // Limit the newest messages first, then render them in chronological order.
  const rows = ((data ?? []) as unknown as CommentRow[]).slice().reverse();
  if (rows.length === 0) return { comments: [], authors: new Map() };

  const authors = await fetchCommentAuthors(roomId, [
    ...new Set(rows.map((row) => row.author_handle)),
  ]);
  const comments: RoomComment[] = [];
  for (const row of rows) {
    const entry = authors.get(row.author_handle);
    if (entry) comments.push(toRoomComment(row, entry));
  }
  return { comments, authors };
}

export async function fetchRoomComments(
  roomId: string,
): Promise<RoomComment[]> {
  return (await loadCommentSnapshot(roomId)).comments;
}

/** POST to lynk-room-comment with the Better Auth token. */
async function invokeRoomComment<T>(
  body: Record<string, unknown>,
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  try {
    const token = await requireBetterAuthToken();
    const { data, error } = await supabase.functions.invoke("lynk-room-comment", {
      body,
      headers: { Authorization: `Bearer ${token}` },
    });
    if (error) return { ok: false, message: error.message || "Edge function error" };
    if (!data?.ok) return { ok: false, message: data?.error?.message || "Request failed" };
    return { ok: true, data: data.data as T };
  } catch (err) {
    return { ok: false, message: (err instanceof Error && err.message) || "Request failed" };
  }
}

// ── Post a comment ───────────────────────────────────────────────────

export async function postRoomComment(params: {
  roomId: string;
  /** The local user's auth id. Not sent: the server takes the author from
   *  the session. Used as the returned comment's authorId so "is this mine"
   *  checks keep working for anonymous senders. */
  authorId: string;
  body: string;
  parentId?: number | null;
  /** Ignored: the server derives thread position from parentId. */
  rootId?: number | null;
  /** Ignored: the server derives thread position from parentId. */
  depth?: number;
  mentions?: Mention[];
  author?: RoomCommentAuthor;
}): Promise<RoomComment | null> {
  const res = await invokeRoomComment<{ comment: CommentRow }>({
    action: "post",
    roomId: params.roomId,
    body: params.body,
    parentId: params.parentId || null,
    mentions: params.mentions || [],
  });
  if (!res.ok) {
    console.error("[RoomComments] post error:", res.message);
    return null;
  }
  const sender = { authorId: params.authorId, author: params.author };
  for (const feed of roomFeeds.get(params.roomId) ?? []) {
    feed.inserted(res.data.comment, params.author ? sender : undefined);
  }
  return toRoomComment(res.data.comment, sender);
}

/**
 * Delete a message. Allowed for its author and for room moderators; the
 * server checks both. To ban the author, pass `comment.authorId` (a handle for
 * anonymous authors) to videoApi.banUser, which resolves it inside the room.
 */
export async function deleteRoomComment(params: {
  roomId: string;
  commentId: number;
}): Promise<boolean> {
  const res = await invokeRoomComment<{ deleted: boolean }>({
    action: "delete",
    roomId: params.roomId,
    commentId: params.commentId,
  });
  if (!res.ok) {
    console.error("[RoomComments] delete error:", res.message);
    return false;
  }
  for (const feed of roomFeeds.get(params.roomId) ?? []) feed.deleted(params.commentId);
  return true;
}

// ── Real-time subscription ───────────────────────────────────────────

/** Snapshots (reconnect, edits, fallbacks) start at most this often. */
const COMMENT_MIN_RELOAD_MS = 250;

let commentSubscriptionId = 0;

/**
 * Subscribe after admission; onSync is authoritative, including removals.
 *
 * One snapshot loads the history. After that an inserted or deleted row is
 * applied from its realtime payload (comment-feed.ts) and costs no read unless
 * its author has not been resolved yet. Reconnects, updates, the fallback poll
 * and any payload the feed rejects take a fresh snapshot.
 */
export function subscribeToRoomComments(
  roomId: string,
  onNewComment: (comment: RoomComment) => void,
  options?: {
    resolveAuthor?: (authorId: string) => RoomCommentAuthor | undefined;
    onDeleted?: (commentId: number) => void;
    onSync?: (comments: RoomComment[]) => void;
    onError?: (error: unknown) => void;
  },
): () => void {
  let cancelled = false;
  let previous: RoomComment[] = [];
  const reportError = (error: unknown) => {
    if (cancelled) return;
    console.error("[RoomComments] sync failed:", error);
    options?.onError?.(error);
  };
  const feed = createCommentFeed({
    roomId,
    resolveAuthors: (handles) => fetchCommentAuthors(roomId, handles),
    requestSnapshot: () => sync.invalidate(),
    onComments: (current) => {
      if (cancelled) return;
      const comments = current.map((comment) => ({
        ...comment,
        // A cached profile can never name an anonymous author.
        author: comment.author?.isAnonymous
          ? comment.author
          : (options?.resolveAuthor?.(comment.authorId) ?? comment.author),
      }));
      if (options?.onSync) {
        options.onSync(comments);
      } else {
        const before = new Set(previous.map((comment) => comment.id));
        const after = new Set(comments.map((comment) => comment.id));
        for (const comment of comments) {
          if (!before.has(comment.id)) onNewComment(comment);
        }
        for (const comment of previous) {
          if (!after.has(comment.id)) options?.onDeleted?.(comment.id);
        }
      }
      previous = comments;
    },
  });
  const sync = createRoomSnapshotSync({
    load: async () => {
      feed.snapshotStarted();
      try {
        return await loadCommentSnapshot(roomId);
      } catch (error) {
        feed.snapshotFailed();
        throw error;
      }
    },
    onError: reportError,
    minIntervalMs: COMMENT_MIN_RELOAD_MS,
    onSnapshot: feed.snapshotLoaded,
  });
  const channel = bindRoomSnapshotChanges(
    freshChannel(`room-comments:${roomId}:consumer-${++commentSubscriptionId}`),
    "room_comments",
    roomId,
    sync.invalidate,
    feed,
  ).subscribe((status, error) => {
    if (cancelled) return;
    // Taking the first snapshot after subscription closes the fetch/listen
    // gap; every reconnect also recovers events missed while disconnected.
    if (status === "SUBSCRIBED") sync.invalidate();
    else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      reportError(error ?? new Error(`Comment subscription ${status.toLowerCase()}`));
    }
  });
  const feeds = roomFeeds.get(roomId) ?? new Set<CommentFeed>();
  feeds.add(feed);
  roomFeeds.set(roomId, feeds);
  sync.invalidate();

  return () => {
    if (cancelled) return;
    cancelled = true;
    sync.stop();
    feed.stop();
    feeds.delete(feed);
    if (feeds.size === 0) roomFeeds.delete(roomId);
    void supabase.removeChannel(channel);
  };
}

// ── Thread builder ───────────────────────────────────────────────────

/** Build threaded comment tree from flat list. Max 2 levels. */
export function buildCommentThreads(comments: RoomComment[]): RoomComment[] {
  const rootComments: RoomComment[] = [];
  const repliesByRootId = new Map<number, RoomComment[]>();
  const visibleRoots = new Set(comments.filter((comment) => comment.depth === 0).map((comment) => comment.id));

  for (const comment of comments) {
    if (comment.depth === 0) {
      rootComments.push({ ...comment, replies: [] });
    } else {
      const rootId = comment.rootId ?? comment.parentId;
      if (rootId == null || !visibleRoots.has(rootId)) {
        // The latest-message window can exclude an older thread root. Keep
        // its in-window replies visible without inventing a parent or changing
        // their server metadata (reply/moderation actions still need it).
        rootComments.push({ ...comment, replies: [] });
      } else {
        if (!repliesByRootId.has(rootId)) {
          repliesByRootId.set(rootId, []);
        }
        repliesByRootId.get(rootId)!.push(comment);
      }
    }
  }

  // Attach replies to their root comments
  for (const root of rootComments) {
    root.replies = repliesByRootId.get(root.id) || [];
  }

  return rootComments;
}
