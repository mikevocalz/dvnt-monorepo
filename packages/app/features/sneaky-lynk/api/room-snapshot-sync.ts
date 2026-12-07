import type { RealtimeChannel } from "@supabase/supabase-js";

/** Reads a paced sync may start back to back before pacing applies. */
const IMMEDIATE_READS = 5;

/**
 * Realtime is an invalidation signal, not an ordered stream of hydrated rows.
 * A slow roster/profile read must never put a departed member or deleted
 * comment back. Coalesce changes, discard invalidated reads, and fetch again.
 */
export function createRoomSnapshotSync<T>(options: {
  load: () => Promise<T>;
  onSnapshot: (snapshot: T) => void;
  onError?: (error: unknown) => void;
  retryMs?: number;
  pollMs?: number;
  /**
   * Sustained-churn pacing. Isolated changes still read at once (a small
   * allowance of immediate reads); past it, reads start this far apart.
   */
  minIntervalMs?: number;
}) {
  let stopped = false;
  let running = false;
  let dirty = false;
  let revision = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  const minIntervalMs = options.minIntervalMs ?? 0;
  let allowance = IMMEDIATE_READS;
  let refilledAt = Date.now();

  /** Milliseconds until the next read may start; spends one read when zero. */
  function takeRead(): number {
    if (minIntervalMs <= 0) return 0;
    const now = Date.now();
    // A wall clock stepped backwards must not stall the refill.
    if (now < refilledAt) refilledAt = now;
    const earned = Math.floor((now - refilledAt) / minIntervalMs);
    if (earned > 0) {
      allowance = Math.min(IMMEDIATE_READS, allowance + earned);
      refilledAt = allowance === IMMEDIATE_READS ? now : refilledAt + earned * minIntervalMs;
    }
    if (allowance === 0) return refilledAt + minIntervalMs - now;
    allowance -= 1;
    return 0;
  }

  async function drain() {
    if (running || stopped) return;
    running = true;
    try {
      while (dirty && !stopped) {
        for (let wait = takeRead(); wait > 0; wait = takeRead()) {
          await new Promise<void>((resolve) => setTimeout(resolve, wait));
          if (stopped) return;
        }
        dirty = false;
        const requestedRevision = revision;
        try {
          const snapshot = await options.load();
          if (!stopped && requestedRevision === revision) {
            options.onSnapshot(snapshot);
          }
        } catch (error) {
          if (!stopped && requestedRevision === revision) {
            options.onError?.(error);
            // A transient read failure is not an empty room. Keep the last
            // good snapshot and retry even if no more DB events arrive.
            if (!stopped) retry = setTimeout(invalidate, options.retryMs ?? 2_000);
          }
        }
      }
    } finally {
      running = false;
    }
  }

  function invalidate() {
    if (stopped) return;
    if (retry !== undefined) clearTimeout(retry);
    retry = undefined;
    revision += 1;
    dirty = true;
    void drain();
  }

  // Some networks permit REST but block websockets entirely. A bounded
  // authoritative refresh also recovers events silently missed by realtime.
  const poll = setInterval(invalidate, options.pollMs ?? 15_000);

  return {
    invalidate,
    stop() {
      stopped = true;
      dirty = false;
      clearInterval(poll);
      if (retry !== undefined) clearTimeout(retry);
    },
  };
}

/** The column `video_heartbeat` rewrites on every member row each interval. */
const HEARTBEAT_COLUMN = "last_seen_at";

function rowFingerprint(row: Record<string, unknown>): string {
  return JSON.stringify(
    Object.keys(row)
      .filter((column) => column !== HEARTBEAT_COLUMN)
      .sort()
      .map((column) => [column, row[column]]),
  );
}

/**
 * True when an UPDATE is a heartbeat: the heartbeat column moved and every
 * other visible column matches the last event seen for that row. A 30 s
 * heartbeat from every member would otherwise make every client reload the
 * whole roster N times per interval. Anything else reloads, including the
 * first event for a row, a payload without the row, and an update that leaves
 * the heartbeat column alone (it changed a column this viewer cannot read).
 */
function createHeartbeatFilter() {
  const seen = new Map<string, { fingerprint: string; heartbeat: unknown }>();
  return (row: unknown): boolean => {
    if (!row || typeof row !== "object") return false;
    const record = row as Record<string, unknown>;
    if (record.id == null) return false;
    const key = String(record.id);
    const next = { fingerprint: rowFingerprint(record), heartbeat: record[HEARTBEAT_COLUMN] };
    const previous = seen.get(key);
    seen.set(key, next);
    return !!previous &&
      previous.fingerprint === next.fingerprint &&
      next.heartbeat != null &&
      previous.heartbeat !== next.heartbeat;
  };
}

/**
 * Lets a consumer apply INSERT and DELETE payloads itself instead of reloading.
 * It owns the fallback: a payload it cannot use must end in a snapshot.
 */
export interface RoomRowChanges {
  inserted: (row: unknown) => void;
  deleted: (id: unknown) => void;
}

/** DELETE may contain only the primary key, so it cannot use room_id filters. */
export function bindRoomSnapshotChanges(
  channel: RealtimeChannel,
  table: "video_room_members" | "room_comments",
  roomId: string,
  invalidate: () => void,
  changes?: RoomRowChanges,
): RealtimeChannel {
  const filter = `room_id=eq.${roomId}`;
  const isHeartbeat = table === "video_room_members" ? createHeartbeatFilter() : null;
  channel.on("postgres_changes", { event: "INSERT", schema: "public", table, filter }, (payload) => {
    isHeartbeat?.(payload.new);
    // Realtime reports a row it had to truncate in `errors`; never render one.
    if (changes && !payload.errors) changes.inserted(payload.new);
    else invalidate();
  });
  channel.on("postgres_changes", { event: "UPDATE", schema: "public", table, filter }, (payload) => {
    if (isHeartbeat?.(payload.new)) return;
    invalidate();
  });
  return channel.on("postgres_changes", {
    event: "DELETE",
    schema: "public",
    table,
  }, (payload) => {
    const old = payload.old as { id?: unknown; room_id?: string | number } | undefined;
    const oldRoomId = old?.room_id;
    // The optional room hint saves work, but an id-only deletion must still be
    // handled. A replacement snapshot is always fetched under RLS.
    if (oldRoomId != null && String(oldRoomId) !== roomId) return;
    if (changes) changes.deleted(old?.id);
    else invalidate();
  });
}
