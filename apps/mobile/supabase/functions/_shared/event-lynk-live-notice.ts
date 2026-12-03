/**
 * "The host is live" notice for a Sneaky Lynk event.
 *
 * Ticket holders bought a seat in a room that opens only when the host starts
 * it. When that happens each of them gets an in-app notification and a push
 * that open the event page, which is the door to the room.
 *
 * Sent once per start: the only caller is startEventLynk, on the one call for
 * which start_event_lynk_atomic reports `started: true`. That RPC flips the
 * lifecycle to live under a row lock, so a repeated or concurrent start gets
 * `started: false` and never reaches this module. There is no retry: a notice
 * lost to an outage is logged, not re-sent, because nothing records which
 * holders it already reached.
 *
 * Recipients come from `tickets` alone, never from the caller. An in-person
 * event with a companion Lynk, and an ordinary Lynk, send nothing.
 */
import { ADMISSION_TICKET_STATUSES, isSneakyLynkEvent } from "./event-access.ts";
import { watchNotificationFields } from "./watch-notification.ts";

/**
 * These rooms seat at most 50, so 49 ticket holders is the real ceiling. The
 * cap only stops a mis-linked event with a large ticket list from turning one
 * start into an unbounded fan-out.
 */
export const LIVE_NOTICE_MAX_TICKETS = 500;
/** PostgREST encodes an `in` list in the URL; keep each list well under its length limit. */
const QUERY_CHUNK = 200;
/** Expo's push API rejects a request carrying more than 100 messages. */
const PUSH_CHUNK = 100;
const PUSH_URL = "https://exp.host/--/api/v2/push/send";
const TAG = "[event-lynk-live-notice]";

export interface LiveNoticeResult {
  /** In-app notification rows written. */
  notified: number;
  /** Push messages Expo accepted for delivery. */
  pushed: number;
}

function siteUrl(): string {
  const configured = typeof Deno !== "undefined" ? Deno.env.get("PUBLIC_SITE_URL") : "";
  return (configured || "https://dvntapp.live").replace(/\/$/, "");
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Notify every admission ticket holder of `eventId` that the room is live.
 * `actor` is the auth id of whoever started it. Throws when the event or its
 * tickets cannot be read; a failed write or push is logged and the other
 * channel still runs.
 */
export async function sendEventLynkLiveNotice(
  db: any,
  eventId: number,
  actor: string,
): Promise<LiveNoticeResult> {
  const { data: event, error: eventError } = await db.from("events")
    .select("id, host_id, title, status, start_date, location_type, lynk_room_id")
    .eq("id", eventId).maybeSingle();
  if (eventError) throw new Error("Could not read the event");
  if (!event || !isSneakyLynkEvent(event)) return { notified: 0, pushed: 0 };
  if (["cancelled", "deleted"].includes(event.status ?? "")) return { notified: 0, pushed: 0 };

  const { data: tickets, error: ticketError } = await db.from("tickets")
    .select("user_id").eq("event_id", event.id)
    .in("status", ADMISSION_TICKET_STATUSES).eq("category", "admission")
    .limit(LIVE_NOTICE_MAX_TICKETS);
  if (ticketError) throw new Error("Could not read the event's tickets");
  if ((tickets?.length ?? 0) >= LIVE_NOTICE_MAX_TICKETS) {
    console.error(`${TAG} event ${event.id} has more than ${LIVE_NOTICE_MAX_TICKETS} admission tickets; the rest are not notified`);
  }
  // The host and whoever pressed Start are in the room already. A guest ticket
  // has no account, so there is no device or activity feed to reach.
  const holders = [...new Set<string>(
    (tickets ?? []).map((ticket: any) => ticket.user_id)
      .filter((id: unknown): id is string => typeof id === "string" && id !== "" && id !== event.host_id && id !== actor),
  )];
  if (holders.length === 0) return { notified: 0, pushed: 0 };

  // notifications and push_tokens key on the integer users.id, tickets on the auth id.
  const recipients: number[] = [];
  let actorId: number | null = null;
  for (const chunk of chunks([...holders, actor], QUERY_CHUNK)) {
    const { data: rows, error } = await db.from("users").select("id, auth_id").in("auth_id", chunk);
    if (error) throw new Error("Could not resolve the ticket holders");
    for (const row of rows ?? []) {
      if (row.auth_id === actor) actorId = row.id;
      else recipients.push(row.id);
    }
  }
  if (recipients.length === 0) return { notified: 0, pushed: 0 };

  const entityId = String(event.id);
  const title = event.title || "Your Sneaky Lynk";
  const body = "The host is live. Open the event to join.";

  let notified = 0;
  // event_broadcast is the existing "organizer message to ticket holders"
  // type: both apps already show its body inline and open the event page.
  const { error: insertError } = await db.from("notifications").insert(
    recipients.map((recipient) => ({
      recipient_id: recipient,
      actor_id: actorId,
      type: "event_broadcast",
      entity_type: "event",
      entity_id: entityId,
      entity_payload: { title, body },
    })),
  );
  if (insertError) {
    console.error(`${TAG} event ${event.id} in-app notice failed:`, insertError);
  } else {
    notified = recipients.length;
  }

  let pushed = 0;
  const tokens: { token: string; user_id: number }[] = [];
  for (const chunk of chunks(recipients, QUERY_CHUNK)) {
    const { data: rows, error } = await db.from("push_tokens").select("token, user_id").in("user_id", chunk);
    if (error) {
      console.error(`${TAG} event ${event.id} push token read failed:`, error);
      continue;
    }
    tokens.push(...(rows ?? []));
  }
  const url = `${siteUrl()}/e/${entityId}`;
  for (const chunk of chunks(tokens, PUSH_CHUNK)) {
    const messages = chunk.map((row) => ({
      ...watchNotificationFields("event_broadcast", { eventId: entityId, eventStartAt: event.start_date }),
      to: row.token,
      title: `${title} is live`,
      body: "The host just started. Open the event to join.",
      data: {
        type: "event_broadcast",
        eventId: entityId,
        recipientId: String(row.user_id),
        issuedAt: Date.now() / 1000,
        entityType: "event",
        entityId,
        entityTitle: title,
        url,
      },
      sound: "default",
      channelId: "default",
    }));
    try {
      const response = await fetch(PUSH_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages),
      });
      if (!response.ok) throw new Error(`Expo push answered ${response.status}`);
      pushed += messages.length;
    } catch (error) {
      console.error(`${TAG} event ${event.id} push to ${messages.length} device(s) failed:`, error);
    }
  }
  return { notified, pushed };
}

/**
 * Send the notice without letting it cost the host their start. On the edge
 * runtime the work outlives the response; anywhere else it is awaited. Never
 * rejects.
 */
export async function announceEventLynkLive(db: any, eventId: number, actor: string): Promise<void> {
  const work = sendEventLynkLiveNotice(db, eventId, actor).then(
    () => undefined,
    (error) => console.error(`${TAG} event ${eventId} notice failed:`, error),
  );
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(work);
    return;
  }
  await work;
}
