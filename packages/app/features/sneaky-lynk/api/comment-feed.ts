/**
 * Room chat as a stream: realtime INSERT and DELETE payloads are applied to
 * the last snapshot instead of triggering a new one.
 *
 * Realtime evaluates the room_comments SELECT policy and column grants for
 * each subscriber before it delivers a row, so a delivered row is one the
 * viewer could have selected. Anything this module cannot prove complete goes
 * back to an authoritative snapshot: a malformed or foreign-room payload, an
 * author lookup that fails, and a full window that lost a message. UPDATE,
 * reconnect and the fallback poll are snapshots too (see comments.ts).
 */

import { compareComments } from "./comment-sync.ts";
import type { Mention, RoomComment, RoomCommentAuthor } from "./comments";

/** Chat shows the newest messages only; a snapshot reads exactly this many. */
export const COMMENT_WINDOW = 200;

/** The columns a client may select from room_comments. */
export interface CommentRow {
  id: number;
  room_id: string;
  author_handle: string;
  body: string;
  parent_id: number | null;
  root_id: number | null;
  depth: number;
  mentions: Mention[] | null;
  created_at: string;
}

/** What this viewer may know about the author behind one author_handle. */
export interface CommentAuthorEntry {
  authorId: string;
  author?: RoomCommentAuthor;
}

export type CommentAuthors = Map<string, CommentAuthorEntry>;

export interface CommentSnapshot {
  comments: RoomComment[];
  /** Keyed by author_handle, for every handle in `comments`. */
  authors: CommentAuthors;
}

const isRowId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

const isRowIdOrNull = (value: unknown): value is number | null =>
  value === null || isRowId(value);

// Ordering compares created_at as text, so a payload must use the same
// ISO 8601 layout PostgREST returns in snapshots.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

/** A complete row of this room, or null when the payload cannot be trusted. */
export function parseCommentRow(raw: unknown, roomId: string): CommentRow | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const { id, room_id, author_handle, body, parent_id, root_id, depth, mentions, created_at } = row;
  if (
    !isRowId(id) ||
    room_id !== roomId ||
    typeof author_handle !== "string" || author_handle.length === 0 ||
    typeof body !== "string" ||
    !isRowIdOrNull(parent_id) ||
    !isRowIdOrNull(root_id) ||
    typeof depth !== "number" || !Number.isSafeInteger(depth) || depth < 0 ||
    !(mentions === null || Array.isArray(mentions)) ||
    typeof created_at !== "string" || !ISO_TIMESTAMP.test(created_at)
  ) {
    return null;
  }
  return {
    id,
    room_id,
    author_handle,
    body,
    parent_id,
    root_id,
    depth,
    mentions: mentions as Mention[] | null,
    created_at,
  };
}

export function toRoomComment(row: CommentRow, entry: CommentAuthorEntry): RoomComment {
  return {
    id: row.id,
    roomId: row.room_id,
    authorId: entry.authorId,
    body: row.body,
    parentId: row.parent_id ?? null,
    rootId: row.root_id ?? null,
    depth: row.depth ?? 0,
    mentions: row.mentions || [],
    createdAt: row.created_at,
    author: entry.author,
  };
}

export function createCommentFeed(options: {
  roomId: string;
  /** Resolves every given handle against the room's current roster. */
  resolveAuthors: (handles: string[]) => Promise<CommentAuthors>;
  requestSnapshot: () => void;
  onComments: (comments: RoomComment[]) => void;
  window?: number;
}) {
  const limit = options.window ?? COMMENT_WINDOW;
  let stopped = false;
  let ready = false;
  let loading = false;
  let resolving = false;
  let comments: RoomComment[] = [];
  let authors: CommentAuthors = new Map();
  // A snapshot read may predate a change delivered while it was in flight.
  const insertedDuringLoad = new Map<number, { row: CommentRow; sender?: CommentAuthorEntry }>();
  const deletedDuringLoad = new Set<number>();
  const awaitingAuthor = new Map<number, CommentRow>();

  const emit = () => options.onComments(comments);

  /** True when the visible list changed. */
  function place(row: CommentRow, sender?: CommentAuthorEntry): boolean {
    if (sender && !authors.has(row.author_handle)) authors.set(row.author_handle, sender);
    const entry = authors.get(row.author_handle);
    if (!entry) {
      awaitingAuthor.set(row.id, row);
      return false;
    }
    awaitingAuthor.delete(row.id);
    if (comments.some((comment) => comment.id === row.id)) return false;
    comments = [...comments, toRoomComment(row, entry)].sort(compareComments).slice(-limit);
    return true;
  }

  function dropAwaiting(handles: Set<string>) {
    for (const row of [...awaitingAuthor.values()]) {
      if (handles.has(row.author_handle)) awaitingAuthor.delete(row.id);
    }
  }

  async function resolveAwaiting() {
    if (resolving || stopped) return;
    resolving = true;
    try {
      while (!stopped) {
        const handles = [...new Set([...awaitingAuthor.values()].map((row) => row.author_handle))];
        if (handles.length === 0) return;
        let resolved: CommentAuthors;
        try {
          resolved = await options.resolveAuthors(handles);
        } catch {
          // The snapshot carries these rows and owns error reporting and retry.
          if (stopped) return;
          dropAwaiting(new Set(handles));
          options.requestSnapshot();
          continue;
        }
        if (stopped) return;
        const unresolved = new Set(handles.filter((handle) => !resolved.has(handle)));
        for (const [handle, entry] of resolved) authors.set(handle, entry);
        if (unresolved.size > 0) {
          dropAwaiting(unresolved);
          options.requestSnapshot();
        }
        let changed = false;
        for (const row of [...awaitingAuthor.values()]) {
          if (authors.has(row.author_handle) && place(row)) changed = true;
        }
        if (changed) emit();
      }
    } finally {
      resolving = false;
    }
  }

  function clearLoad() {
    loading = false;
    insertedDuringLoad.clear();
    deletedDuringLoad.clear();
  }

  return {
    /** Call when a snapshot read begins. */
    snapshotStarted() {
      clearLoad();
      loading = true;
    },

    snapshotFailed() {
      clearLoad();
    },

    snapshotLoaded(snapshot: CommentSnapshot) {
      if (stopped) return;
      const inSnapshot = new Set(snapshot.comments.map((comment) => comment.id));
      const late = [...insertedDuringLoad.values()].filter(({ row }) => !inSnapshot.has(row.id));
      comments = snapshot.comments.filter((comment) => !deletedDuringLoad.has(comment.id));
      const lostFromFullWindow =
        snapshot.comments.length >= limit && comments.length < snapshot.comments.length;
      authors = new Map(snapshot.authors);
      ready = true;
      clearLoad();
      for (const id of [...awaitingAuthor.keys()]) {
        if (inSnapshot.has(id)) awaitingAuthor.delete(id);
      }
      for (const { row, sender } of late) place(row, sender);
      for (const row of [...awaitingAuthor.values()]) place(row);
      emit();
      if (lostFromFullWindow) options.requestSnapshot();
      void resolveAwaiting();
    },

    /**
     * A realtime INSERT payload, or the row a confirmed local post returned.
     * `sender` is the viewer's own identity for their own post: it must show
     * at once, and the next snapshot replaces it with the roster's answer.
     */
    inserted(raw: unknown, sender?: CommentAuthorEntry) {
      if (stopped) return;
      const row = parseCommentRow(raw, options.roomId);
      if (!row) {
        options.requestSnapshot();
        return;
      }
      if (loading) insertedDuringLoad.set(row.id, { row, sender });
      // Before the first snapshot there is no history to append to.
      if (!ready) return;
      if (place(row, sender)) emit();
      else void resolveAwaiting();
    },

    /** The primary key from a realtime DELETE, or of a confirmed local delete. */
    deleted(id: unknown) {
      if (stopped) return;
      if (!isRowId(id)) {
        options.requestSnapshot();
        return;
      }
      if (loading) {
        deletedDuringLoad.add(id);
        insertedDuringLoad.delete(id);
      }
      awaitingAuthor.delete(id);
      const remaining = comments.filter((comment) => comment.id !== id);
      if (remaining.length === comments.length) return;
      const windowWasFull = comments.length >= limit;
      comments = remaining;
      emit();
      // Older history may now fit; only a snapshot can bring it back.
      if (windowWasFull) options.requestSnapshot();
    },

    stop() {
      stopped = true;
      clearLoad();
      awaitingAuthor.clear();
    },
  };
}
