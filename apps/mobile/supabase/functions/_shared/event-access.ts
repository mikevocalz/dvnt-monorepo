/** Server-side event access. A URL, RSVP, or old room membership is not an invite. */
export interface EventAccessRow {
  id: number;
  host_id: string;
  visibility?: string | null;
  status?: string | null;
  ticketing_enabled?: boolean | null;
  start_date?: string | null;
  end_date?: string | null;
  is_hidden?: boolean | null;
  publish_at?: string | null;
  location_type?: string | null;
  lynk_room_id?: string | null;
  age_restriction?: string | null;
  effective_deadline?: string | null;
}

/**
 * Hidden by the organizer, or publish_at not reached yet. Same rule as
 * can_view_event (20261003110000_event_hide_and_publish_at); an unparseable
 * publish_at counts as unpublished.
 */
export function isUnpublished(event: Pick<EventAccessRow, "is_hidden" | "publish_at">, now = Date.now()): boolean {
  if (event.is_hidden === true) return true;
  if (event.publish_at == null || event.publish_at === "") return false;
  const at = Date.parse(event.publish_at);
  return !Number.isFinite(at) || at > now;
}

/**
 * A Sneaky Lynk event is held in its Lynk room: the event is virtual and the
 * room is the venue. An in-person event with a companion Lynk is not one, and
 * keeps the ordinary event and Lynk rules.
 */
export function isSneakyLynkEvent(
  event: { location_type?: string | null; lynk_room_id?: string | null },
): boolean {
  return event.location_type === "virtual" && !!event.lynk_room_id;
}

/** Ticket states that admit their holder: bought, or already checked in. */
export const ADMISSION_TICKET_STATUSES = ["active", "scanned"];

async function exists(query: any): Promise<boolean> {
  const { data, error } = await query.limit(1).maybeSingle();
  if (error) throw new Error("Could not verify event access");
  return !!data;
}

/** Co-organizer roles that host an event's Lynk (same rule as event-lynk-host.ts). */
const LYNK_HOST_ROLES = ["admin", "editor"];

/** How long before the start time a host may start a Sneaky Lynk event. */
export const EVENT_LYNK_START_LEAD_MS = 15 * 60 * 1000;

export async function eventRelationships(db: any, event: EventAccessRow, userId: string | null) {
  if (!userId) return { organizer: false, ticket: false, invited: false };
  // In a ticketed Sneaky Lynk event everyone in the room who is not a host
  // holds a ticket, staff included. A scanner or other staff role still opens
  // the event (staff invite, below) but needs a ticket for the room.
  const hostsOnly = isSneakyLynkEvent(event);
  let coOrganizer = db.from("event_co_organizers")
    .select("id").eq("event_id", event.id).eq("user_id", userId).eq("accepted", true);
  if (hostsOnly) coOrganizer = coOrganizer.in("role", LYNK_HOST_ROLES);
  const [organizer, ticket, guestInvite, staffInvite] = await Promise.all([
    userId === event.host_id ? Promise.resolve(true) : exists(coOrganizer),
    exists(db.from("tickets").select("id").eq("event_id", event.id).eq("user_id", userId)
      .in("status", ADMISSION_TICKET_STATUSES).eq("category", "admission")),
    exists(db.from("event_invites").select("id").eq("event_id", event.id)
      .eq("invited_user_id", userId).in("status", ["pending", "accepted"])),
    // A staff invite the host has sent but the invitee has not accepted yet is
    // still an invitation. event_co_organizers has no INSERT policy, so the row
    // can only come from the host's invite-co-organizer call — nobody can
    // self-invite. It lands in `invited`, never in `organizer`: being invited
    // must open the event, not hand over host privileges before accepting.
    exists(db.from("event_co_organizers").select("id")
      .eq("event_id", event.id).eq("user_id", userId)),
  ]);
  return { organizer, ticket, invited: guestInvite || staffInvite };
}

/** Apply before inventory reservations, zero-cost issuance, or Stripe calls. */
export async function canAccessEvent(
  db: any, eventId: number, userId: string | null, options?: { memberOnlyLynkCheckout?: boolean },
): Promise<boolean> {
  if (!Number.isSafeInteger(eventId) || eventId <= 0) return false;
  const { data: event, error } = await db.from("events")
    .select("id, host_id, visibility, status, is_hidden, publish_at, location_type, lynk_room_id").eq("id", eventId).maybeSingle();
  if (error) throw new Error("Could not verify event access");
  if (!event || ["cancelled", "deleted"].includes(event.status)) return false;
  if (!userId && options?.memberOnlyLynkCheckout && isSneakyLynkEvent(event)) return false;
  // A hidden or not-yet-published event admits the same people a private one
  // does: host, co-organizers, invitees and admission ticket holders.
  if (event.visibility !== "private" && !isUnpublished(event)) return true;
  const access = await eventRelationships(db, event, userId);
  return access.organizer || access.ticket || access.invited;
}

export type LinkedLynkAdultDenial = { reason: "verification_required" | "underage" | "operator_denied" | "verification_unavailable"; message: string };

/** Linked Lynks require a passed ID with a document date of birth, regardless of rollout exemptions. */
export async function linkedLynkAdultDenial(
  db: any, event: Pick<EventAccessRow, "lynk_room_id" | "age_restriction">, actor: string | null, now = new Date(),
): Promise<LinkedLynkAdultDenial | null> {
  if (!event.lynk_room_id) return null;
  const verify = { reason: "verification_required", message: "Verify your ID in Account before accessing this Sneaky Lynk." } as const;
  const unavailable = { reason: "verification_unavailable", message: "We couldn't confirm your ID right now. Try again." } as const;
  if (!actor) return verify;
  try {
    const [policy, record] = await Promise.all([
      db.from("verified_admission_policy").select("denylist").eq("id", 1).maybeSingle(),
      db.from("identity_verifications").select("user_id,status,date_of_birth").eq("user_id", actor).maybeSingle(),
    ]);
    if (policy.error || !policy.data || record.error) return unavailable;
    if (Array.isArray(policy.data.denylist) && policy.data.denylist.includes(actor)) {
      return { reason: "operator_denied", message: "This account can't access this Sneaky Lynk." };
    }
    const dob: unknown = record.data?.date_of_birth;
    if (record.data?.user_id !== actor || record.data?.status !== "passed" ||
        typeof dob !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) return verify;
    const parsed = new Date(dob + "T00:00:00Z");
    if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== dob) return verify;
    const minimum = event.age_restriction === "21+" ? 21 : 18;
    const cutoff = new Date(Date.UTC(now.getUTCFullYear() - minimum, now.getUTCMonth(), now.getUTCDate()));
    if (cutoff.getUTCMonth() !== now.getUTCMonth()) cutoff.setUTCDate(0);
    if (dob > cutoff.toISOString().slice(0, 10)) return { reason: "underage", message: `You must be at least ${minimum} to access this Sneaky Lynk.` };
    return null;
  } catch {
    return unavailable;
  }
}

/** Run only after event visibility is authorized and before money or inventory moves. */
export async function eventLynkCheckoutAdultDenial(
  db: any, eventId: number, actor: string | null,
): Promise<LinkedLynkAdultDenial | null> {
  const { data, error } = await db.from("events")
    .select("id,location_type,lynk_room_id,age_restriction").eq("id", eventId).maybeSingle();
  if (error || !data) return { reason: "verification_unavailable", message: "We couldn't confirm event requirements right now. Try again." };
  // A physical event's optional companion room requires verified admission
  // when joining the Lynk, not when buying a ticket to the physical venue.
  return isSneakyLynkEvent(data) ? linkedLynkAdultDenial(db, data, actor) : null;
}

/** Assumed run-time when events.end_date is NULL — same convention as
 *  COALESCE(end_date, start_date + interval '6 hours') in the RPCs and
 *  _shared/sales-cutoff.ts. */
const ASSUMED_EVENT_LENGTH_MS = 6 * 60 * 60 * 1000;

/** Link identity must agree with the deadline snapshot. This never exposes ticket inventory. */
export async function loadEventRoomDeadlines(
  db: any, events: Pick<EventAccessRow, "id" | "location_type" | "lynk_room_id" | "effective_deadline">[],
): Promise<void> {
  const linked = events.filter(isSneakyLynkEvent);
  for (let offset = 0; offset < linked.length; offset += 100) {
    const batch = linked.slice(offset, offset + 100);
    const { data, error } = await db.rpc("event_lynk_deadlines", { p_event_ids: batch.map((event) => event.id) });
    if (error || !Array.isArray(data)) throw new Error("Could not verify the event room deadline");
    const rows = new Map(data.map((row: { event_id: number; room_uuid: string; deadline: string | null }) => [row.event_id, row] as const));
    for (const event of batch) {
      const row = rows.get(event.id);
      if (!row || row.room_uuid !== event.lynk_room_id || (row.deadline !== null && !Number.isFinite(Date.parse(row.deadline)))) {
        throw new Error("Invalid event room deadline");
      }
      event.effective_deadline = row.deadline;
    }
  }
}

/** Shared list/token deadline. Preserve the existing plan allowance and event rules. */
export function eventRoomDeadline(
  event: Pick<EventAccessRow, "start_date" | "end_date" | "effective_deadline">,
  room: { created_at?: string | null; ends_at?: string | null },
): number | null {
  if (event.effective_deadline !== undefined) return event.effective_deadline === null ? null : Date.parse(event.effective_deadline);
  const start = Date.parse(event.start_date ?? "");
  if (!Number.isFinite(start)) return null;
  const end = Date.parse(event.end_date ?? "");
  // Free-plan rooms used to expire five minutes after being created, days before
  // a scheduled event. Preserve the plan duration, starting at the event's start.
  const roomEnd = Date.parse(room.ends_at ?? "");
  const roomCreated = Date.parse(room.created_at ?? "");
  const durationEnd = Number.isFinite(roomEnd) && Number.isFinite(roomCreated)
    ? Math.max(start, roomCreated) + Math.max(0, roomEnd - roomCreated) : roomEnd;
  let effectiveEnd: number | null;
  if (Number.isFinite(end)) {
    const candidates = [end, durationEnd].filter(Number.isFinite);
    effectiveEnd = Math.min(...candidates);
  } else {
    // end_date NULL → the event is assumed to run start+6h. That bound is a
    // floor, not a cap: the plan-shifted window (start+5min for a free room
    // created before doors) must not report the session as ended while the
    // event is still running. A longer plan window still wins.
    effectiveEnd = Math.max(
      start + ASSUMED_EVENT_LENGTH_MS,
      ...[durationEnd].filter(Number.isFinite),
    );
  }
  return effectiveEnd;
}

export function hasEventRoomAdmission(
  event: Pick<EventAccessRow, "ticketing_enabled" | "location_type" | "lynk_room_id">,
  access: { organizer: boolean; ticket: boolean; invited: boolean },
): boolean {
  return access.organizer || ((event.ticketing_enabled || isSneakyLynkEvent(event)) ? access.ticket : access.ticket || access.invited);
}

export type EventRoomAccess =
  | { ok: true; linked: boolean; endsAt: string | null; event?: EventAccessRow & { lynk_room_id?: string | null } }
  | { ok: false; code: "forbidden" | "conflict"; message: string; detail: Record<string, unknown> };

/** Pure decision function, shared by all token rails through the resolver below. */
export function decideEventRoomAccess(
  event: EventAccessRow | null,
  access: { organizer: boolean; ticket: boolean; invited: boolean },
  room: { created_at?: string | null; ends_at?: string | null; status?: string | null },
  now = Date.now(),
  /** event_lynk_lifecycle.state === 'live': a host pressed Start. */
  started = false,
  lifecycleState?: string,
): EventRoomAccess {
  const deny = (reason: string, message: string, code: "forbidden" | "conflict" = "forbidden"): EventRoomAccess =>
    ({ ok: false, code, message, detail: { reason } });
  if (!event) return { ok: true, linked: false, endsAt: room.ends_at ?? null };
  if (["cancelled", "deleted"].includes(event.status ?? ""))
    return deny("event_unavailable", "This event is no longer available", "conflict");
  // Even a room invite/old membership cannot replace admission to a paid event.
  if (!hasEventRoomAdmission(event, access)) {
    const ticketRequired = event.ticketing_enabled || isSneakyLynkEvent(event);
    return deny(ticketRequired ? "event_ticket_required" : "event_invite_required",
      ticketRequired ? "An active admission ticket is required for this event" : "This event requires an invitation");
  }
  if ((room.status != null && room.status !== "open") || ["ended", "cancelled"].includes(lifecycleState ?? ""))
    return deny("room_ended", "This Lynk has ended", "conflict");
  const start = Date.parse(event.start_date ?? "");
  if (!Number.isFinite(start)) return deny("event_schedule_missing", "The event schedule is not ready", "conflict");
  const effectiveEnd = eventRoomDeadline(event, room);
  if (effectiveEnd !== null && now >= effectiveEnd)
    return deny("session_expired", "This event's live session has ended", "conflict");
  // A host may start a Sneaky Lynk event from 15 minutes before its start
  // time; joining is starting, so an earlier join is refused the same way.
  if (access.organizer && !started && isSneakyLynkEvent(event) && now < start - EVENT_LYNK_START_LEAD_MS) {
    const opensAt = new Date(start - EVENT_LYNK_START_LEAD_MS).toISOString();
    return { ok: false, code: "conflict", message: "You can start this Lynk 15 minutes before its start time",
      detail: { reason: "too_early", opensAt } };
  }
  // The room opens when a host starts it, not when the clock reaches
  // start_date. Until then an eligible guest waits (event-lynk-room "wait").
  if (!access.organizer && !started)
    return { ok: false, code: "conflict", message: "Waiting for the host to start", detail: { reason: "waiting_for_host", startsAt: event.start_date } };
  return { ok: true, linked: true, endsAt: effectiveEnd === null ? null : new Date(effectiveEnd).toISOString() };
}

export async function resolveEventRoomAccess(db: any, room: any, userId: string): Promise<EventRoomAccess> {
  if (room.room_kind === "call") return { ok: true, linked: false, endsAt: room.ends_at ?? null };
  const { data: events, error } = await db.from("events")
    .select("id, host_id, visibility, status, ticketing_enabled, start_date, end_date, location_type, lynk_room_id, age_restriction")
    .eq("lynk_room_id", room.uuid).limit(2);
  if (error || events?.length > 1) throw new Error("Could not verify the linked event");
  const event = events?.[0] ?? null;
  const access = event ? await eventRelationships(db, event, userId)
    : { organizer: false, ticket: false, invited: false };
  if (event && isSneakyLynkEvent(event) && access.ticket && !access.organizer) {
    const denied = await linkedLynkAdultDenial(db, event, userId);
    if (denied) return { ok: false, code: "forbidden", message: denied.message, detail: { reason: denied.reason } };
  }
  let state: string | undefined;
  if (event) {
    // Fail closed: an unreadable lifecycle row must not let a guest in early.
    const { data: lifecycle, error: lifecycleError } = await db.from("event_lynk_lifecycle")
      .select("state").eq("event_id", event.id).maybeSingle();
    if (lifecycleError) throw new Error("Could not verify the event room state");
    state = lifecycle?.state;
  }
  if (event) await loadEventRoomDeadlines(db, [event]);
  const decision = decideEventRoomAccess(event, access, room, Date.now(), state === "live", state);
  // video_join_room needs the row to start the room when a host joins.
  return decision.ok && event ? { ...decision, event: { ...event, lynk_room_id: room.uuid } } : decision;
}
