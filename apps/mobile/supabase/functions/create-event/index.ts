/**
 * Edge Function: create-event
 * Creates an event with Better Auth verification and service-role DB writes.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  verifySession,
  corsHeaders,
  optionsResponse,
} from "../_shared/verify-session.ts";
import { checkRateLimit, WRITE_LIMIT } from "../_shared/rate-limit.ts";
import { resolveVerifiedAdmission, admissionRefusal } from "../_shared/verified-admission.ts";
import {
  creatorStandingRefusal,
  resolveCreatorStanding,
} from "../_shared/creator-standing.ts";

interface ApiResponse<T = unknown> {
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}

function jsonResponse<T>(
  req: Request,
  data: ApiResponse<T>,
  status = 200,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(req), "Content-Type": "application/json" },
  });
}

function errorResponse(
  req: Request,
  code: string,
  message: string,
  status = 200,
): Response {
  console.error(`[Edge:create-event] Error: ${code} - ${message}`);
  return jsonResponse(req, { ok: false, error: { code, message } }, status);
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Media URL guard: only hosted http(s) URLs may persist. blob:/data:/file:
 * URLs are browser/device-local — dead for every other viewer (this is how
 * events ended up with broken flyers). Null them instead of storing garbage.
 */
function hostedUrl(value: unknown): string | null {
  const t = text(value);
  return t && /^https?:\/\//i.test(t) ? t : null;
}

function isIanaZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function textList(value: unknown): string | null {
  if (Array.isArray(value)) {
    const lines = value
      .filter((v) => typeof v === "string")
      .map((v) => v.trim())
      .filter(Boolean);
    return lines.length > 0 ? lines.join("\n") : null;
  }
  return text(value);
}

function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeVisibility(value: unknown): "public" | "private" | "link_only" {
  if (value === "private" || value === "link_only" || value === "public") {
    return value;
  }
  if (value === "unlisted") return "link_only";
  return "public";
}

// Canonical Event Type has its own existing text column.
function normalizeEventType(value: unknown): string | null {
  const v = text(value);
  const allowed = new Set([
    "virtual_session",
    "party",
    "picnic",
    "game_night",
    "panel",
    "happy_hour",
    "wine_down",
    "kickback",
    "ball",
    "kiki",
    "pool_party",
    "spoken_word",
    "open_mic",
    "karaoke",
    "bike_ride",
    "walk_run",
    "fitness_training",
    "yoga",
    "meditation",
    "bate_session",
    "sex_party",
    "kink_fetish_party",
    "glory_hole",
    "cruising",
    "cum_dump",
    "training",
    "cooking_class",
    "mixology",
    "dance_class",
    "other",
  ]);
  return v !== null && allowed.has(v) ? v : null;
}

function normalizeCategory(value: unknown): string | null {
  const v = text(value);
  if (!v) return null;
  return ["music", "sports", "art", "food", "tech", "business", "health", "other"].includes(v) ? v : "other";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST") {
    return errorResponse(req, "validation_error", "Method not allowed", 405);
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const supabaseServiceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !supabaseServiceKey) {
      return errorResponse(req, "internal_error", "Server configuration error", 500);
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${supabaseServiceKey}` } },
    });

    const authUserId = await verifySession(supabaseAdmin, req);
    if (!authUserId) {
      return errorResponse(req, "unauthorized", "Invalid or expired session", 401);
    }

    // Verified-only admission. A client that skips the banner is still refused.
    const admission = await resolveVerifiedAdmission(supabaseAdmin, authUserId);
    if (admission.state === "blocked") {
      const refusal = admissionRefusal(admission);
      return errorResponse(req, refusal.code, refusal.message, 403);
    }

    // A suspended, paused or rejected creator cannot host an event either.
    // Before this, creator_hosts was consulted only by creator-program's
    // `schedule` action, so the normal publish rail ignored the suspension
    // entirely. Runs before the insert and before the idempotent replay
    // lookup, so a refusal publishes nothing.
    const standing = await resolveCreatorStanding(supabaseAdmin, authUserId);
    if (standing.state === "refused") {
      const refusal = creatorStandingRefusal(standing);
      return errorResponse(req, refusal.code, refusal.message, 403);
    }

    const rl = checkRateLimit(authUserId, "create-event", WRITE_LIMIT);
    if (!rl.allowed) {
      return errorResponse(
        req,
        "rate_limited",
        "Too many requests. Try again shortly.",
      );
    }

    let body: Record<string, unknown>;
    try {
      body = await req.json();
    } catch {
      return errorResponse(req, "validation_error", "Invalid JSON body", 400);
    }

    const expectedAuthId = text(body.expectedAuthId);
    if (expectedAuthId && expectedAuthId !== authUserId) {
      return errorResponse(req, "account_changed", "Your account changed. Sign in to the intended host account and try again.");
    }
    const clientRequestId = text(body.clientRequestId);
    if (clientRequestId && !/^[A-Za-z0-9_-]{8,128}$/.test(clientRequestId)) {
      return errorResponse(req, "validation_error", "Invalid publish request ID");
    }
    // Network timeouts are ambiguous: return the first successful publish.
    if (clientRequestId) {
      const existing = await supabaseAdmin.from("events").select("*")
        .eq("host_id", authUserId).eq("client_request_id", clientRequestId).maybeSingle();
      if (existing.error) return errorResponse(req, "internal_error", "Could not verify the previous publish attempt", 500);
      if (existing.data) return jsonResponse(req, { ok: true, data: { event: existing.data, replayed: true } });
    }

    if (body.showAttendanceCount != null && typeof body.showAttendanceCount !== "boolean") {
      return errorResponse(req, "validation_error", "Attendance count visibility must be a boolean", 400);
    }
    if (body.showAttendees != null && typeof body.showAttendees !== "boolean") {
      return errorResponse(req, "validation_error", "Attendee visibility must be a boolean", 400);
    }

    const title = text(body.title);
    const startDate = text(body.date) || text(body.startDate);
    const location = text(body.location) || (body.isOnline === true ? "Online" : null);
    if (!title) return errorResponse(req, "validation_error", "Title is required");
    if (!startDate || Number.isNaN(new Date(startDate).getTime())) {
      return errorResponse(req, "validation_error", "Valid start date is required");
    }
    if (!location) {
      return errorResponse(req, "validation_error", "Location is required");
    }

    const coverImageUrl = hostedUrl(body.image) || hostedUrl(body.coverImageUrl);
    const maxAttendees = finiteNumber(body.maxAttendees);
    const price = finiteNumber(body.price);
    const locationLat = finiteNumber(body.locationLat);
    const locationLng = finiteNumber(body.locationLng);
    const ageRestriction = text(body.ageRestriction);
    const locationType = text(body.locationType);

    const insertPayload: Record<string, unknown> = {
      host_id: authUserId,
      ...(clientRequestId ? { client_request_id: clientRequestId } : {}),
      title,
      description: text(body.description) || "",
      start_date: startDate,
      location,
      cover_image_url: coverImageUrl,
      image: coverImageUrl,
      images: Array.isArray(body.images)
        ? body.images.filter(
            (m: unknown) =>
              typeof (m as { url?: unknown })?.url === "string" &&
              /^https?:\/\//i.test((m as { url: string }).url),
          )
        : [],
      youtube_video_url: text(body.youtubeVideoUrl),
      price: price != null && price >= 0 ? price : 0,
      is_online: body.isOnline === true,
      visibility: normalizeVisibility(body.visibility),
      // The link in "anyone with the link can open it". Without it a link_only
      // event's only URL is slugify(title) — guessable from the title alone.
      // 32 hex chars, matching the events.share_slug column default
      // (replace(gen_random_uuid()::text, '-', '')) so both insert paths mint
      // the same shape. The client never chooses this value.
      share_slug: crypto.randomUUID().replace(/-/g, ""),
      status: "active",
    };

    if (maxAttendees != null && maxAttendees > 0) {
      insertPayload.max_attendees = Math.floor(maxAttendees);
    }
    // A requested companion room is a publishing precondition, not optional
    // decoration. Replay above stays harmless even if a published room ended.
    const lynkRoomId = text(body.lynkRoomId);
    if (body.lynkRoomId != null && body.lynkRoomId !== "") {
      if (!lynkRoomId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(lynkRoomId)) {
        return errorResponse(req, "validation_error", "Invalid Sneaky Lynk room. Prepare the room again before publishing.", 400);
      }
      const { data: room, error: roomError } = await supabaseAdmin.from("video_rooms")
        .select("uuid,created_by,is_public,status,ends_at").eq("uuid", lynkRoomId).maybeSingle();
      if (roomError) return errorResponse(req, "internal_error", "Could not verify the Sneaky Lynk room. Retry publishing.", 500);
      if (room && room.created_by !== authUserId) {
        return errorResponse(req, "forbidden", "Only your own private Sneaky Lynk room can be attached to this event.", 403);
      }
      if (room && room.is_public !== false) {
        return errorResponse(req, "validation_error", "Event Sneaky Lynk rooms must be private.", 400);
      }
      const deadline = room?.ends_at ? Date.parse(room.ends_at) : null;
      if (!room || room.status !== "open" || (deadline !== null && (!Number.isFinite(deadline) || deadline <= Date.now()))) {
        return errorResponse(req, "room_unavailable", "Your prepared Sneaky Lynk room expired or ended. Prepare a new room and retry. Your event has not been published.", 409);
      }
      const { data: linked, error: linkedError } = await supabaseAdmin.from("events")
        .select("id").eq("lynk_room_id", lynkRoomId).maybeSingle();
      if (linkedError) return errorResponse(req, "internal_error", "Could not verify the room's event link. Retry publishing.", 500);
      if (linked) return errorResponse(req, "room_already_linked", "This Sneaky Lynk room already belongs to another event.", 409);
      insertPayload.lynk_room_id = lynkRoomId;
    }

    if (locationLat != null) insertPayload.location_lat = locationLat;
    if (locationLng != null) insertPayload.location_lng = locationLng;
    if (text(body.locationName)) insertPayload.location_name = text(body.locationName);
    if (text(body.locationAddress)) insertPayload.location_address = text(body.locationAddress);
    if (locationType === "virtual" || locationType === "physical") {
      insertPayload.location_type = locationType;
    }
    const typeInput = text(body.event_type);
    const categoryInput = text(body.category) || text(body.eventCategory);
    const eventType = normalizeEventType(typeInput || categoryInput);
    if (typeInput && !eventType) {
      return errorResponse(req, "validation_error", "Pick a valid event type", 400);
    }
    if (eventType) insertPayload.event_type = eventType;
    // Only explicit organizer opt-in opens protected event attendance. Ordinary
    // types ignore the setting and never retain a latent opt-in for a later edit.
    if (typeof body.showAttendanceCount === "boolean") insertPayload.show_attendance_count = body.showAttendanceCount;
    insertPayload.show_attendees = (eventType === "sex_party" || !!insertPayload.lynk_room_id)
      && body.showAttendees === true;
    const category = normalizeCategory(categoryInput);
    if (category) insertPayload.category = category;
    if (ageRestriction === "18+" || ageRestriction === "21+" || ageRestriction === "none") {
      insertPayload.age_restriction = ageRestriction;
    }
    // An end before the start is the "ended before it began" event. The
    // create forms check this too, but a client is not a gate. There is no DB
    // CHECK on purpose: a constraint on the events insert once broke every
    // publish, so this rule lives in app code.
    const endDate = text(body.endDate);
    if (endDate) {
      const endMs = new Date(endDate).getTime();
      if (Number.isNaN(endMs)) {
        return errorResponse(req, "validation_error", "End date is not a valid date");
      }
      if (endMs < new Date(startDate).getTime()) {
        return errorResponse(
          req,
          "validation_error",
          "The event ends before it starts. Set an end time after the start.",
        );
      }
      insertPayload.end_date = endDate;
    }
    // Hide the event, or schedule when it goes public (E06). Validated here,
    // not by a DB CHECK, for the same reason as the end date above.
    if (body.isHidden !== undefined && body.isHidden !== null && typeof body.isHidden !== "boolean") {
      return errorResponse(req, "validation_error", "isHidden must be true or false");
    }
    insertPayload.is_hidden = body.isHidden === true;
    const publishAt = text(body.publishAt);
    if (publishAt) {
      const publishMs = new Date(publishAt).getTime();
      if (Number.isNaN(publishMs)) {
        return errorResponse(req, "validation_error", "Go-public time is not a valid date");
      }
      if (publishMs > new Date(startDate).getTime()) {
        return errorResponse(
          req,
          "validation_error",
          "Set the go-public time before the event starts.",
        );
      }
      insertPayload.publish_at = new Date(publishMs).toISOString();
    } else {
      insertPayload.publish_at = null;
    }
    // Venue timezone (IANA name). The client always sends it; physical events
    // render start/end in this zone (event-time.ts) — dropping it made every
    // event display in the viewer's local zone instead of the venue's.
    const eventTz = text(body.eventTz);
    // Shape check, then ask Intl: "legacy_unknown" passes the regex but is not
    // a zone, and every client would fall back to an unlabelled time for it.
    // A bad zone is dropped (NULL), never a reason to refuse the event.
    if (
      eventTz &&
      /^[A-Za-z_+-]+(?:\/[A-Za-z0-9_+-]+){0,2}$/.test(eventTz) &&
      eventTz.length <= 64 &&
      isIanaZone(eventTz)
    ) {
      insertPayload.event_tz = eventTz;
    }
    if (typeof body.ticketingEnabled === "boolean") {
      insertPayload.ticketing_enabled = body.ticketingEnabled;
    }
    if (text(body.dressCode)) insertPayload.dress_code = text(body.dressCode);
    if (text(body.doorPolicy)) insertPayload.door_policy = text(body.doorPolicy);
    if (textList(body.lineup)) insertPayload.lineup = textList(body.lineup);
    if (textList(body.perks)) insertPayload.perks = textList(body.perks);
    if (text(body.disclaimers)) insertPayload.disclaimers = text(body.disclaimers);
    if (hostedUrl(body.flyerImageUrl)) insertPayload.flyer_image_url = hostedUrl(body.flyerImageUrl);
    if (hostedUrl(body.videoFlyerUrl)) insertPayload.video_flyer_url = hostedUrl(body.videoFlyerUrl);
    if (typeof body.nsfw === "boolean") insertPayload.nsfw = body.nsfw;
    // Do not allow a stale or modified client to publish an adult type as Sweet.
    if (["bate_session", "kink_fetish_party", "sex_party", "glory_hole", "cruising", "cum_dump"].includes(eventType || "")) {
      insertPayload.nsfw = true;
    }

    const { data: event, error } = await supabaseAdmin
      .from("events")
      .insert(insertPayload)
      .select()
      .single();

    // The unique (host, request) index resolves concurrent retries atomically.
    if (error?.code === "23505" && clientRequestId) {
      const existing = await supabaseAdmin.from("events").select("*")
        .eq("host_id", authUserId).eq("client_request_id", clientRequestId).maybeSingle();
      if (!existing.error && existing.data) return jsonResponse(req, { ok: true, data: { event: existing.data, replayed: true } });
    }
    // Cron can end the prepared room after preflight but before the insert.
    // Only this exact authoritative trigger refusal is safe to discard/retry;
    // unrelated constraints and uncertain insert errors must keep the cache.
    if (error?.code === "23514" && error.message === "This Sneaky Lynk room is no longer available. Prepare a new room before publishing.") {
      return errorResponse(req, "room_unavailable", error.message, 409);
    }
    if (error || !event) {
      console.error("[Edge:create-event] insert error:", error);
      return errorResponse(
        req,
        "internal_error",
        error?.message || "Failed to create event",
        500,
      );
    }

    return jsonResponse(req, { ok: true, data: { event } });
  } catch (err) {
    console.error("[Edge:create-event] unexpected:", err);
    return errorResponse(req, "internal_error", "Unexpected server error", 500);
  }
});
