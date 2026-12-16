/**
 * Edge Function: event-lynk-room
 *
 * The waiting room in front of an event's Sneaky Lynk, modelled on Zoom: the
 * room opens when a host starts it, and nobody else gets in before that.
 *
 *   action "wait"  (any eligible guest, body { room_id })
 *     A host who calls "wait" (opens their own room) starts it, as Zoom does
 *     when the host joins: same lifecycle change as "start", idempotent.
 *     Before the host starts, records the caller in event_lynk_waiting and
 *     answers { state: "scheduled", admitted: false, sneakyLynkEvent, ticketed }
 *     so the lobby can tell a ticket holder of a Sneaky Lynk event that the
 *     ticket is a seat and a host no-show is refunded. Clients call it every
 *     WAIT_HEARTBEAT_MS while they sit in the waiting room. Once the room is
 *     live it answers { admitted: true } and the client calls video_join_room,
 *     which still applies bans, capacity and verified admission.
 *
 *   action "list"  (host only, body { event_id })
 *     Lifecycle state plus the guests seen in the last WAITING_FRESH_MS.
 *
 *   action "status" (anyone who may view the event, body { event_id })
 *     Read-only lifecycle for the event card: { state, startsAt, opensAt,
 *     liveAt, hostPresent }. A ticket holder learns the Lynk has ended or was
 *     cancelled without waiting for the event clock.
 *
 *   action "start_bound" (host only, body { event_id, expected_room_id })
 *   Legacy action "start" accepts body { event_id }.
 *     scheduled/ready -> live. Idempotent: a second start answers 200 with
 *     started: false. Refused for a cancelled or ended event and for a room
 *     that has ended. Marks every waiting guest admitted; it never writes
 *     video_room_members, so starting cannot skip the join path's gates.
 *
 * "Host" is _shared/event-lynk-host.ts: owner or accepted admin/editor
 * co-organizer. Every read that decides access fails closed with a 500.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import { verifySession, corsHeaders, optionsResponse } from "../_shared/verify-session.ts";
import {
  canAccessEvent, decideEventRoomAccess, EVENT_LYNK_START_LEAD_MS, eventRelationships, isSneakyLynkEvent, linkedLynkAdultDenial, loadEventRoomDeadlines,
} from "../_shared/event-access.ts";
import { isEventLynkHost } from "../_shared/event-lynk-host.ts";
import { startEventLynk } from "../_shared/event-lynk-start.ts";
import { resolveVerifiedAdmission, admissionRefusal } from "../_shared/verified-admission.ts";
import { resolveCreatorStanding, creatorStandingRefusal } from "../_shared/creator-standing.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

/** Clients heartbeat "wait" this often; the client mirror polls at the same rate. */
export const WAIT_HEARTBEAT_MS = 5_000;
/** A guest not seen for this long has left the waiting room. */
export const WAITING_FRESH_MS = 30_000;
const EVENT_COLUMNS =
  "id,host_id,visibility,status,ticketing_enabled,start_date,end_date,lynk_room_id,location_type,age_restriction";

function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}
const fail = (req: Request, status: number, error: string, reason?: string, extra: Record<string, unknown> = {}) =>
  json(req, { ok: false, error, ...(reason ? { reason } : {}), ...extra }, status);

class ReadError extends Error {}

async function lifecycleState(db: any, eventId: number): Promise<string> {
  const { data, error } = await db.from("event_lynk_lifecycle").select("state")
    .eq("event_id", eventId).maybeSingle();
  if (error) throw new ReadError("lifecycle");
  return data?.state || "scheduled";
}

async function handleWait(req: Request, db: any, actor: string, body: any) {
  const roomId = typeof body.room_id === "string" ? body.room_id : "";
  if (!roomId) return fail(req, 400, "room_id required");
  const { data: events, error } = await db.from("events").select(EVENT_COLUMNS)
    .eq("lynk_room_id", roomId).limit(2);
  if (error || (events?.length ?? 0) > 1) throw new ReadError("event");
  const event = events?.[0];
  if (!event) return fail(req, 404, "Event Lynk not found", "not_found");

  const state = await lifecycleState(db, event.id);
  const access = await eventRelationships(db, event, actor);
  if (isSneakyLynkEvent(event) && access.ticket && !access.organizer) {
    const denied = await linkedLynkAdultDenial(db, event, actor);
    if (denied) return fail(req, denied.reason === "verification_unavailable" ? 503 : 403, denied.message, denied.reason);
  }
  const { data: room, error: roomError } = await db.from("video_rooms")
    .select("status,created_at,ends_at").eq("uuid", roomId).maybeSingle();
  if (roomError) throw new ReadError("room");
  if (!room) return fail(req, 409, "This Lynk has ended", "room_ended");
  await loadEventRoomDeadlines(db, [event]);
  const decision = decideEventRoomAccess(event, access, room, Date.now(), state === "live", state);
  if (decision.ok) {
    // A host opening their own room starts it. An organizer who is not a
    // host (a scanner) gets in without starting anything.
    if (state !== "live" && access.organizer) {
      let host: boolean;
      try {
        host = await isEventLynkHost(db, event, actor);
      } catch {
        throw new ReadError("host");
      }
      if (host) {
        const standing = await resolveCreatorStanding(db, actor);
        if (standing.state === "refused") {
          const refusal = creatorStandingRefusal(standing);
          return fail(req, refusal.reason === "standing_unavailable" ? 503 : 403, refusal.message, refusal.reason);
        }
        const result = await startEventLynk(db, event, actor);
        if (!result.ok) return startRefusal(req, result);
        return json(req, { ok: true, state: "live", admitted: true, started: result.started });
      }
    }
    return json(req, { ok: true, state, admitted: true });
  }

  const reason = String(decision.detail.reason);
  if (reason !== "waiting_for_host") {
    const opensAt = typeof decision.detail.opensAt === "string" ? { opensAt: decision.detail.opensAt } : {};
    return fail(req, decision.code === "forbidden" ? 403 : 409, decision.message, reason, opensAt);
  }
  // Insert sets joined_at; a heartbeat only moves last_seen_at.
  const { error: upsertError } = await db.from("event_lynk_waiting").upsert(
    { event_id: event.id, user_id: actor, last_seen_at: new Date().toISOString() },
    { onConflict: "event_id,user_id" },
  );
  if (upsertError) throw new ReadError("waiting upsert");
  return json(req, {
    ok: true, state, admitted: false, startsAt: event.start_date,
    pollMs: WAIT_HEARTBEAT_MS,
    sneakyLynkEvent: isSneakyLynkEvent(event),
    ticketed: event.ticketing_enabled === true,
  });
}

async function loadHostedEvent(req: Request, db: any, actor: string, body: any) {
  const rawEventId = body.event_id;
  const eventId = typeof rawEventId === "number" ||
    (typeof rawEventId === "string" && /^[1-9]\d*$/.test(rawEventId)) ? Number(rawEventId) : NaN;
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return { res: fail(req, 400, "event_id required") };
  const { data: event, error } = await db.from("events").select(EVENT_COLUMNS)
    .eq("id", eventId).maybeSingle();
  if (error) throw new ReadError("event");
  if (!event?.lynk_room_id) return { res: fail(req, 404, "Event Lynk not found", "not_found") };
  let host: boolean;
  try {
    host = await isEventLynkHost(db, event, actor);
  } catch {
    throw new ReadError("host");
  }
  if (!host) return { res: fail(req, 403, "Only a host can do this", "not_host") };
  return { event };
}

async function handleList(req: Request, db: any, actor: string, body: any) {
  const { res, event } = await loadHostedEvent(req, db, actor, body);
  if (res) return res;
  const state = await lifecycleState(db, event.id);
  const { data: room, error: roomError } = await db.from("video_rooms")
    .select("status,created_at,ends_at").eq("uuid", event.lynk_room_id).maybeSingle();
  if (roomError) throw new ReadError("room");
  await loadEventRoomDeadlines(db, [event]);
  const decision = decideEventRoomAccess(
    event, { organizer: true, ticket: false, invited: false },
    room ?? { status: "ended" }, Date.now(), state === "live", state,
  );
  if (!decision.ok) {
    if (decision.detail.reason === "event_schedule_missing")
      return fail(req, 409, decision.message, String(decision.detail.reason));
    // Before the start window the room is scheduled, not ended.
    if (decision.detail.reason === "too_early") {
      return json(req, { ok: true, state, count: 0, waiting: [], opensAt: decision.detail.opensAt });
    }
    // A stale lifecycle row must not keep a dead room looking live, or expose
    // a lingering waiting list. This is a read-only effective state.
    const terminal = state === "cancelled" || ["cancelled", "deleted"].includes(event.status)
      ? "cancelled" : "ended";
    return json(req, { ok: true, state: terminal, count: 0, waiting: [] });
  }
  const since = new Date(Date.now() - WAITING_FRESH_MS).toISOString();
  const { data: rows, error } = await db.from("event_lynk_waiting")
    .select("joined_at,last_seen_at").eq("event_id", event.id)
    .is("admitted_at", null).gte("last_seen_at", since)
    .order("joined_at", { ascending: true }).limit(200);
  if (error) throw new ReadError("waiting list");
  // Waiting happens before membership (and its anonymity choice) exists.
  // Never resolve profiles or expose stable member identifiers in this roster.
  const waiting = (rows || []).map((r: any, index: number) => ({
    userId: `waiting-${index + 1}`,
    username: null,
    displayName: null,
    avatar: null,
    joinedAt: r.joined_at,
  }));
  return json(req, { ok: true, state, count: waiting.length, waiting });
}

async function handleStart(req: Request, db: any, actor: string, body: any) {
  const { res, event } = await loadHostedEvent(req, db, actor, body);
  if (res) return res;
  // Older clients omit this field. New clients bind their exact displayed room
  // to the existing atomic RPC's expected-room check through this event snapshot.
  if (body.action === "start_bound" || Object.prototype.hasOwnProperty.call(body, "expected_room_id")) {
    if (typeof body.expected_room_id !== "string" ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(body.expected_room_id)) {
      return fail(req, 400, "expected_room_id invalid", "invalid_room_id");
    }
    if (body.expected_room_id !== event.lynk_room_id) {
      return fail(req, 409, "This event’s Lynk has changed. Refresh the event and try again.", "event_link_changed");
    }
  }
  // Starting opens the room to its guests, even before the host asks for media.
  // Apply the same current hosting policy as room creation and joining.
  const standing = await resolveCreatorStanding(db, actor);
  if (standing.state === "refused") {
    const refusal = creatorStandingRefusal(standing);
    return fail(req, refusal.reason === "standing_unavailable" ? 503 : 403, refusal.message, refusal.reason);
  }
  let result;
  try {
    result = await startEventLynk(db, event, actor);
  } catch (err) {
    throw new ReadError((err as Error).message);
  }
  if (!result.ok) return startRefusal(req, result);
  return json(req, { ok: true, state: "live", started: result.started, admitted: result.admitted, roomId: event.lynk_room_id });
}

function startRefusal(req: Request, result: { message: string; reason: string; state?: string; opensAt?: string }) {
  return fail(req, 409, result.message, result.reason, {
    ...(result.state ? { state: result.state } : {}),
    ...(result.opensAt ? { opensAt: result.opensAt } : {}),
  });
}

/**
 * Lifecycle for the event card. Anyone who may view the event may read it:
 * state is what the live list already shows, and nothing here names a guest.
 * A stale row never reads live: an ended room or a cancelled event wins.
 */
async function handleStatus(req: Request, db: any, actor: string, body: any) {
  const rawEventId = body.event_id;
  const eventId = typeof rawEventId === "number" ||
    (typeof rawEventId === "string" && /^[1-9]\d*$/.test(rawEventId)) ? Number(rawEventId) : NaN;
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return fail(req, 400, "event_id required");
  if (!await canAccessEvent(db, eventId, actor)) return fail(req, 404, "Event Lynk not found", "not_found");
  const { data: event, error } = await db.from("events").select(EVENT_COLUMNS).eq("id", eventId).maybeSingle();
  if (error) throw new ReadError("event");
  if (!event?.lynk_room_id) return fail(req, 404, "Event Lynk not found", "not_found");
  const [{ data: lifecycle, error: lifecycleError }, { data: room, error: roomError }] = await Promise.all([
    db.from("event_lynk_lifecycle").select("state,live_at,host_left_at,room_uuid")
      .eq("event_id", event.id).maybeSingle(),
    db.from("video_rooms").select("status").eq("uuid", event.lynk_room_id).maybeSingle(),
  ]);
  if (lifecycleError) throw new ReadError("lifecycle");
  if (roomError) throw new ReadError("room");
  const sameRoom = lifecycle?.room_uuid === event.lynk_room_id;
  let state: string = sameRoom && typeof lifecycle?.state === "string" ? lifecycle.state : "scheduled";
  if (["cancelled", "deleted"].includes(event.status)) state = "cancelled";
  else if (!room || room.status !== "open") state = state === "cancelled" ? "cancelled" : "ended";
  const start = Date.parse(event.start_date ?? "");
  return json(req, {
    ok: true,
    state,
    startsAt: event.start_date ?? null,
    opensAt: isSneakyLynkEvent(event) && Number.isFinite(start)
      ? new Date(start - EVENT_LYNK_START_LEAD_MS).toISOString() : null,
    liveAt: sameRoom ? lifecycle?.live_at ?? null : null,
    hostPresent: state === "live" && sameRoom && lifecycle?.host_left_at == null,
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST") return fail(req, 405, "Method not allowed");
  const db = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const actor = await verifySession(db, req);
  if (!actor) return fail(req, 401, "Unauthorized");
  const body = await req.json().catch(() => ({}));
  try {
    if (body.action === "wait" || body.action === "start" || body.action === "start_bound") {
      const admission = await resolveVerifiedAdmission(db, actor);
      if (admission.state === "blocked") {
        const refusal = admissionRefusal(admission);
        return fail(req, 403, refusal.message, refusal.reason);
      }
    }
    if (body.action === "wait") return await handleWait(req, db, actor, body);
    if (body.action === "list") return await handleList(req, db, actor, body);
    if (body.action === "status") return await handleStatus(req, db, actor, body);
    if (body.action === "start" || body.action === "start_bound") return await handleStart(req, db, actor, body);
    return fail(req, 400, "Unknown action");
  } catch (err) {
    console.error("[event-lynk-room] read failed:", (err as Error).message);
    return fail(req, 500, "Could not verify the event room");
  }
});
