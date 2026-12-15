/**
 * "The host is live" notice for a Sneaky Lynk event.
 *
 * Ticket holders bought a seat in a room that opens only when the host starts
 * it. When that happens each of them gets an in-app notification and a push
 * that open the event page, which is the door to the room.
 *
 * Begun once per start: the only caller that can begin a notice is
 * startEventLynk, on the one call for which start_event_lynk_atomic reports
 * `started: true`. That RPC flips the lifecycle to live under a row lock, so a
 * repeated or concurrent start gets `started: false` and never reaches this
 * module.
 *
 * Delivered at most once per holder, however often it is attempted. The
 * database records the notice and what each holder has received
 * (20261203110000_event_lynk_live_notice_delivery.sql): the in-app row is
 * written by the statement that marks it written, and a push is claimed before
 * it is handed to Expo. An attempt therefore only does what is still owed.
 * Attempts come from two places: a few in the background of the start, with
 * backoff, and then the lifecycle sweep, until the notice is sent, has used
 * LIVE_NOTICE_MAX_ATTEMPTS, is older than LIVE_NOTICE_WINDOW_SECONDS, or the
 * room is no longer live.
 *
 * A push is retried only when Expo is known not to have taken it. A send whose
 * outcome is unknown (no answer, a timeout, a gateway error) is recorded as
 * unconfirmed and left alone: a guest who misses a push still has the in-app
 * notice, and a guest pushed twice was told twice.
 *
 * Recipients come from `tickets` alone, never from the caller. An in-person
 * event with a companion Lynk, and an ordinary Lynk, send nothing.
 */
import { ADMISSION_TICKET_STATUSES, isSneakyLynkEvent } from "./event-access.ts";
import { watchNotificationFields } from "./watch-notification.ts";

/**
 * These rooms seat at most lynk_room_seat_cap(), so ticket holders stay below it. The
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

/** Attempts a notice gets in total, counting the start's own and the sweep's. */
export const LIVE_NOTICE_MAX_ATTEMPTS = 6;
/** "The host is live" is not news half an hour on; an unfinished notice is given up then. */
export const LIVE_NOTICE_WINDOW_SECONDS = 30 * 60;
/**
 * The lifecycle sweep leaves an unfinished notice alone until it has been
 * quiet this long, so it never works one the start is still retrying.
 */
export const LIVE_NOTICE_RESUME_AFTER_MS = 2 * 60_000;
/** Waits between the attempts made in the background of the start. */
const BACKGROUND_BACKOFF_MS = [2_000, 6_000];
const PUSH_TIMEOUT_MS = 15_000;

export type LiveNoticeState = "sent" | "sending" | "failed" | "not_applicable";
const STATES: readonly string[] = ["sent", "sending", "failed", "not_applicable"];

export interface LiveNoticeResult {
  /** In-app notification rows this attempt wrote. */
  notified: number;
  /** Push messages Expo accepted in this attempt. */
  pushed: number;
  /** `sending` means something is still owed and another attempt is due. */
  state: LiveNoticeState;
}

interface NoticeAttempt {
  state: LiveNoticeState;
  attempts?: number;
  actor?: string;
  gave_up?: boolean;
  last_error?: string | null;
}

interface NoticeSettlement {
  state: LiveNoticeState;
  attempts?: number;
  in_app_owed?: number;
  push_owed?: number;
  push_unconfirmed?: number;
}

interface NoticeEvent {
  id: number;
  host_id: string;
  title: string | null;
  status: string | null;
  start_date: string | null;
  location_type: string | null;
  lynk_room_id: string | null;
}

interface Audience {
  event: NoticeEvent;
  recipients: number[];
  actorId: number | null;
}

type PushOutcome = "sent" | "retry" | "unconfirmed";

function siteUrl(): string {
  const configured = typeof Deno !== "undefined" ? Deno.env.get("PUBLIC_SITE_URL") : "";
  return (configured || "https://dvntapp.live").replace(/\/$/, "");
}

function chunks<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Who is told: every admission ticket holder with an account, except the host
 * and whoever started the room. Null when the event has nobody to tell.
 * Throws when the event, its tickets or the holders cannot be read.
 */
async function resolveAudience(db: any, eventId: number, actor: string): Promise<Audience | null> {
  const eventRead: { data: NoticeEvent | null; error: unknown } = await db.from("events")
    .select("id, host_id, title, status, start_date, location_type, lynk_room_id")
    .eq("id", eventId).maybeSingle();
  if (eventRead.error) throw new Error("Could not read the event");
  const event = eventRead.data;
  if (!event || !isSneakyLynkEvent(event)) return null;
  if (["cancelled", "deleted"].includes(event.status ?? "")) return null;

  const ticketRead: { data: { user_id: string | null }[] | null; error: unknown } = await db.from("tickets")
    .select("user_id").eq("event_id", event.id)
    .in("status", ADMISSION_TICKET_STATUSES).eq("category", "admission")
    .limit(LIVE_NOTICE_MAX_TICKETS);
  if (ticketRead.error) throw new Error("Could not read the event's tickets");
  const tickets = ticketRead.data ?? [];
  if (tickets.length >= LIVE_NOTICE_MAX_TICKETS) {
    console.error(`${TAG} event ${event.id} has more than ${LIVE_NOTICE_MAX_TICKETS} admission tickets; the rest are not notified`);
  }
  // The host and whoever pressed Start are in the room already. A guest ticket
  // has no account, so there is no device or activity feed to reach.
  const holders = [...new Set<string>(
    tickets.map((ticket) => ticket.user_id)
      .filter((id): id is string => typeof id === "string" && id !== "" && id !== event.host_id && id !== actor),
  )];
  if (holders.length === 0) return null;

  // notifications and push_tokens key on the integer users.id, tickets on the auth id.
  const recipients: number[] = [];
  let actorId: number | null = null;
  for (const chunk of chunks([...holders, actor], QUERY_CHUNK)) {
    const userRead: { data: { id: number; auth_id: string }[] | null; error: unknown } =
      await db.from("users").select("id, auth_id").in("auth_id", chunk);
    if (userRead.error) throw new Error("Could not resolve the ticket holders");
    for (const row of userRead.data ?? []) {
      if (row.auth_id === actor) actorId = row.id;
      else recipients.push(row.id);
    }
  }
  return recipients.length === 0 ? null : { event, recipients, actorId };
}

/**
 * Hand one batch to Expo and say what is known about it afterwards. Only an
 * answer that means "not taken" allows a retry; silence does not.
 */
async function pushBatch(eventId: number, messages: unknown[]): Promise<PushOutcome> {
  try {
    const response = await fetch(PUSH_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
    });
    if (response.ok) return "sent";
    console.error(`${TAG} event ${eventId} push to ${messages.length} device(s) failed: Expo push answered ${response.status}`);
    // A 4xx or 503 is Expo declining the request. Any other status may come
    // from a gateway in front of a request Expo did process.
    return (response.status >= 400 && response.status < 500) || response.status === 503 ? "retry" : "unconfirmed";
  } catch (error) {
    console.error(`${TAG} event ${eventId} push to ${messages.length} device(s) failed:`, error);
    return "unconfirmed";
  }
}

/**
 * Push to the holders whose push is still owed. Returns how many messages Expo
 * accepted; anything that went wrong is logged and added to `problems`.
 */
async function deliverPushes(db: any, audience: Audience, title: string, problems: string[]): Promise<number> {
  const { event, recipients } = audience;
  const report = async (ids: number[], outcome: PushOutcome | "no_device") => {
    if (ids.length === 0) return;
    const { error } = await db.rpc("complete_event_lynk_live_pushes", {
      p_event_id: event.id, p_recipients: ids, p_outcome: outcome,
    });
    // Left as claimed, these are never sent again, which is the safe reading
    // of a push whose record could not be written.
    if (error) {
      console.error(`${TAG} event ${event.id} push outcome "${outcome}" for ${ids.length} holder(s) not recorded:`, error);
      problems.push("push outcome not recorded");
    }
  };

  const claim: { data: number[] | null; error: unknown } = await db.rpc("claim_event_lynk_live_pushes", {
    p_event_id: event.id, p_recipients: recipients,
  });
  if (claim.error) {
    console.error(`${TAG} event ${event.id} push claim failed:`, claim.error);
    problems.push("push claim failed");
    return 0;
  }
  const claimed = claim.data ?? [];
  if (claimed.length === 0) return 0;

  const tokens: { token: string; user_id: number }[] = [];
  for (const chunk of chunks(claimed, QUERY_CHUNK)) {
    const tokenRead: { data: { token: string; user_id: number }[] | null; error: unknown } =
      await db.from("push_tokens").select("token, user_id").in("user_id", chunk);
    if (tokenRead.error) {
      console.error(`${TAG} event ${event.id} push token read failed:`, tokenRead.error);
      problems.push("push token read failed");
      await report(claimed, "retry");
      return 0;
    }
    tokens.push(...(tokenRead.data ?? []));
  }
  const withDevice = new Set(tokens.map((row) => row.user_id));
  await report(claimed.filter((id) => !withDevice.has(id)), "no_device");

  const entityId = String(event.id);
  const url = `${siteUrl()}/e/${entityId}`;
  const outcomes = new Map<number, PushOutcome>();
  let pushed = 0;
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
    const outcome = await pushBatch(event.id, messages);
    if (outcome === "sent") pushed += messages.length;
    else problems.push(outcome === "retry" ? "push refused" : "push unconfirmed");
    for (const row of chunk) {
      // A holder whose devices fell in batches that fared differently has been
      // reached on some of them; sending again would repeat it there.
      const earlier = outcomes.get(row.user_id);
      outcomes.set(row.user_id, earlier === undefined || earlier === outcome ? outcome : "unconfirmed");
    }
  }
  for (const outcome of ["sent", "retry", "unconfirmed"] as const) {
    await report([...outcomes].filter(([, value]) => value === outcome).map(([id]) => id), outcome);
  }
  return pushed;
}

/**
 * One attempt at the notice for `eventId`: deliver whatever is still owed and
 * record where that leaves it. `actor` is the auth id of whoever started the
 * room; null resumes a notice that an earlier attempt began. Throws only when
 * the notice record itself cannot be read or written.
 */
export async function sendEventLynkLiveNotice(
  db: any,
  eventId: number,
  actor: string | null,
): Promise<LiveNoticeResult> {
  const begun: { data: NoticeAttempt | null; error: unknown } = await db.rpc("begin_event_lynk_live_notice", {
    p_event_id: eventId, p_actor: actor,
    p_max_attempts: LIVE_NOTICE_MAX_ATTEMPTS, p_window_seconds: LIVE_NOTICE_WINDOW_SECONDS,
  });
  const attempt = begun.data;
  if (begun.error || !attempt || !STATES.includes(attempt.state)) throw new Error("Could not open the notice record");
  if (attempt.state !== "sending") {
    if (attempt.gave_up) {
      console.error(`${TAG} event ${eventId} notice given up after ${attempt.attempts ?? 0} attempt(s): ${attempt.last_error ?? "unknown"}`);
    }
    return { notified: 0, pushed: 0, state: attempt.state };
  }
  if (typeof attempt.actor !== "string" || attempt.actor === "") throw new Error("Could not open the notice record");

  const problems: string[] = [];
  let recipients: number[] | null = null;
  let notified = 0;
  let pushed = 0;
  try {
    const audience = await resolveAudience(db, eventId, attempt.actor);
    recipients = audience?.recipients ?? [];
    if (audience) {
      const title = audience.event.title || "Your Sneaky Lynk";
      // event_broadcast is the existing "organizer message to ticket holders"
      // type: both apps already show its body inline and open the event page.
      const written: { data: number | null; error: unknown } = await db.rpc("deliver_event_lynk_live_in_app", {
        p_event_id: eventId, p_recipients: audience.recipients, p_actor_id: audience.actorId,
        p_payload: { title, body: "The host is live. Open the event to join." },
      });
      if (written.error) {
        console.error(`${TAG} event ${eventId} in-app notice failed:`, written.error);
        problems.push("in-app notice failed");
      } else {
        notified = written.data ?? 0;
      }
      pushed = await deliverPushes(db, audience, title, problems);
    }
  } catch (error) {
    console.error(`${TAG} event ${eventId} notice attempt ${attempt.attempts ?? 0} failed:`, error);
    problems.push(describe(error));
  }

  const settled: { data: NoticeSettlement | null; error: unknown } = await db.rpc("settle_event_lynk_live_notice", {
    p_event_id: eventId, p_recipients: recipients, p_error: [...new Set(problems)].join("; ") || null,
  });
  const outcome = settled.data;
  if (settled.error || !outcome || !STATES.includes(outcome.state)) throw new Error("Could not record the notice outcome");
  const summary = `attempt ${attempt.attempts ?? 0}: ${notified} in-app, ${pushed} push`;
  if (outcome.state === "sent" && !outcome.push_unconfirmed) {
    console.log(`${TAG} event ${eventId} notice sent, ${summary}`);
  } else if (outcome.state === "sent") {
    console.error(`${TAG} event ${eventId} notice sent, ${summary}; ${outcome.push_unconfirmed} holder(s) have an unconfirmed push that is not retried`);
  } else {
    const owed = recipients === null
      ? "the ticket holders could not be resolved"
      : `still owed: ${outcome.in_app_owed ?? 0} in-app, ${outcome.push_owed ?? 0} push`;
    console.error(`${TAG} event ${eventId} notice ${outcome.state === "sending" ? "incomplete" : outcome.state}, ${summary}; ${owed} (${[...new Set(problems)].join("; ") || "no error recorded"})`);
  }
  return { notified, pushed, state: outcome.state };
}

/** Another attempt at a notice an earlier one began. Used by the lifecycle sweep. */
export function resumeEventLynkLiveNotice(db: any, eventId: number): Promise<LiveNoticeResult> {
  return sendEventLynkLiveNotice(db, eventId, null);
}

/**
 * Events whose notice was begun and is neither sent nor given up, and has been
 * left alone for LIVE_NOTICE_RESUME_AFTER_MS. Oldest first. Throws when the
 * record cannot be read.
 */
export async function unfinishedEventLynkLiveNotices(db: any, now = Date.now()): Promise<number[]> {
  const read: { data: { event_id: number }[] | null; error: unknown } = await db.from("event_lynk_live_notices")
    .select("event_id").eq("state", "sending")
    .lt("updated_at", new Date(now - LIVE_NOTICE_RESUME_AFTER_MS).toISOString())
    .order("updated_at", { ascending: true }).limit(100);
  if (read.error) throw new Error("Could not read unfinished live notices");
  return (read.data ?? []).map((row) => row.event_id);
}

/**
 * Send the notice without letting it cost the host their start. On the edge
 * runtime the work outlives the response and is retried there with backoff.
 * Anywhere else the start is waiting on it, so it gets the one attempt. Either
 * way an unfinished notice is picked up by the lifecycle sweep. Never rejects.
 */
export async function announceEventLynkLive(db: any, eventId: number, actor: string): Promise<void> {
  const finished = () => sendEventLynkLiveNotice(db, eventId, actor).then(
    (result) => result.state !== "sending",
    (error) => {
      console.error(`${TAG} event ${eventId} notice failed:`, error);
      return false;
    },
  );
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } })
    .EdgeRuntime;
  if (!runtime?.waitUntil) {
    await finished();
    return;
  }
  runtime.waitUntil((async () => {
    for (let retry = 0; !(await finished()) && retry < BACKGROUND_BACKOFF_MS.length; retry++) {
      await new Promise((resolve) => setTimeout(resolve, BACKGROUND_BACKOFF_MS[retry]));
    }
  })());
}
