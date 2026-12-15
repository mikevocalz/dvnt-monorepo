/**
 * Edge Function: process-event-lynk-lifecycle
 *
 * Cron sweep (every 5 min via cron_event_lynk_lifecycle_sweep, which sends
 * x-cron-secret). For every event that still has Lynk work
 * (event_lynk_sweep_page: a non-terminal lifecycle, an open room, a no-show
 * that may still be claimed, or an unfinished no-show refund) it syncs the
 * event_lynk_lifecycle row and ends the room once the event ends or is
 * cancelled. Settled events are not read again.
 *
 * It never opens a room. A room goes live only when a host starts it
 * (event-lynk-room, action "start"), and sync_event_lynk_lifecycle keeps a
 * host-started row live until the event ends.
 *
 * It also makes the later attempts at a Sneaky Lynk event's "host is live"
 * notice when the start could not finish it (_shared/event-lynk-live-notice.ts).
 * The notice record decides what is still owed, so a guest is told once.
 *
 * Auth: header `x-cron-secret: <CRON_SECRET>`, the same Vault-backed
 * dispatcher shape as event-reminders. Fails closed when CRON_SECRET is unset.
 *
 * A row that fails is logged and reported, and the sweep keeps going so one
 * bad event cannot stall the rest. Any failure makes the response 500, which
 * is what net._http_response records for the cron run.
 */

import { closeLynkRtcRoom, LYNK_RTC_TRANSPORT, revokeLynkRtcPeer } from "../_shared/lynk-rtc-media.ts";
import { decideEventRoomAccess, loadEventRoomDeadlines } from "../_shared/event-access.ts";
import { applyPaidEventLynkLimits } from "../_shared/event-lynk-entitlement.ts";
import { resumeEventLynkLiveNotice, unfinishedEventLynkLiveNotices } from "../_shared/event-lynk-live-notice.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CRON_SECRET = Deno.env.get("CRON_SECRET") || "";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...corsHeaders },
  });
}

/** Refund batches one sweep will drive for a single event before the next sweep resumes. */
const NO_SHOW_REFUND_RUNS = 6;

/**
 * Cancel a no-show event and refund its tickets through event-cancel, which
 * works in batches and reports `done: false` until every order is handled.
 * `done: true` is recorded (complete_event_lynk_no_show_refund) so the event
 * leaves the sweep; until then every sweep resumes the run.
 */
async function refundHostNoShow(eventId: number): Promise<{ ok: true; done: boolean } | { ok: false; error: unknown }> {
  for (let run = 0; run < NO_SHOW_REFUND_RUNS; run++) {
    let response: Response;
    try {
      response = await fetch(`${SUPABASE_URL}/functions/v1/event-cancel`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-cron-secret": CRON_SECRET,
          Authorization: `Bearer ${SERVICE_KEY}`,
          apikey: SERVICE_KEY,
        },
        body: JSON.stringify({ eventId, system: "host_no_show" }),
      });
    } catch (error) {
      return { ok: false, error };
    }
    const result = await response.json().catch(() => null);
    if (!response.ok || result?.ok !== true) return { ok: false, error: result?.error ?? response.status };
    if (result.done !== false) return { ok: true, done: true };
  }
  // More orders remain; the next sweep resumes the run.
  return { ok: true, done: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS")
    return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  if (!CRON_SECRET) {
    console.error(
      "[process-event-lynk-lifecycle] CRON_SECRET not set, rejecting request",
    );
    return json({ error: "misconfigured" }, 500);
  }
  if ((req.headers.get("x-cron-secret") || "") !== CRON_SECRET) {
    return json({ error: "unauthorized" }, 401);
  }

  const s = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const input = await req.json().catch(() => null);
  if (input?.scope === "rtcMediaExpiry") {
    const appId = Deno.env.get("FISHJAM_APP_ID");
    const apiKey = Deno.env.get("FISHJAM_API_KEY");
    if (!appId || !apiKey) return json({ ok: false, error: "media configuration missing" }, 500);
    // Close expired database rooms before the provider calls, so their revoked
    // peers can be left to the room DELETE instead of doing redundant work.
    const rooms = await s.rpc("claim_lynk_rtc_provider_cleanup").abortSignal(AbortSignal.timeout(4000));
    const peers = await s.rpc("claim_lynk_rtc_peer_cleanup").abortSignal(AbortSignal.timeout(4000));
    let closed = 0;
    let failed = Number(!!rooms.error) + Number(!!peers.error);
    const options = { baseUrl: `https://fishjam.io/api/v1/connect/${appId}`, apiKey };
    type Job = { provider_room_id: string } & (
      { room_id: number } | { member_id: number; provider_peer_id: string }
    );
    const batch: Job[] = [...(rooms.data ?? []), ...(peers.data ?? [])];
    for (let i = 0; i < batch.length; i += 6) {
      await Promise.all(batch.slice(i, i + 6).map(async (job) => {
        try {
          const peer = "member_id" in job;
          const removed = peer
            ? await revokeLynkRtcPeer(options, job.provider_room_id, job.provider_peer_id)
            : await closeLynkRtcRoom(options, job.provider_room_id);
          if (!removed) {
            failed++;
            return;
          }
          // Retry on errors; confirm provider success/404 against the same
          // exact resource. A later mapping can never be marked as removed.
          const ackAt = new Date().toISOString();
          const ack = peer
            ? s.from("video_room_members").update({ rtc_revoked_at: ackAt })
              .eq("id",job.member_id).eq("rtc_peer_id",job.provider_peer_id)
            : s.from("video_rooms").update({ rtc_closed_at: ackAt })
              .eq("id",job.room_id).eq("fishjam_room_id",job.provider_room_id)
              .eq("media_transport",LYNK_RTC_TRANSPORT).in("status",["ended","closed"]);
          const { error: ackError } = await ack.abortSignal(AbortSignal.timeout(4000));
          if (ackError) failed++;
          else closed++;
        } catch {
          failed++;
        }
      }));
    }
    return json({ ok: !failed, checked: batch.length, closed, failed }, failed ? 500 : 200);
  }
  let changed = 0;
  let checked = 0;
  let cursor = 0;
  const PAGE_SIZE = 500;
  const failed: number[] = [];
  const fail = (id: number, step: string, detail: unknown) => {
    console.error(
      `[process-event-lynk-lifecycle] event ${id} ${step} failed:`,
      detail,
    );
    if (!failed.includes(id)) failed.push(id);
  };

  // Keyset pagination prevents the oldest linked events from permanently
  // consuming the first 500 slots. Each query is bounded and advances by id,
  // so deletion/relinking between pages cannot shift offsets and skip rows.
  while (true) {
    const { data: page, error: pageError } = await s.rpc("event_lynk_sweep_page", {
      p_after: cursor, p_limit: PAGE_SIZE,
    });
    if (pageError) {
      console.error("[process-event-lynk-lifecycle] event page failed:", pageError);
      return json({ ok: false, error: pageError.message, checked, changed, failed }, 500);
    }
    const ids = (page ?? []).map((row: { event_id: number }) => row.event_id);
    if (!ids.length) break;
    const { data: events, error } = await s.from("events")
      .select("id,lynk_room_id,start_date,end_date,status,location_type,ticketing_enabled")
      .in("id", ids).order("id", { ascending: true });
    if (error) {
      console.error("[process-event-lynk-lifecycle] event rows failed:", error);
      return json({ ok: false, error: error.message, checked, changed, failed }, 500);
    }
    if (!events?.length) {
      cursor = ids[ids.length - 1];
      if (ids.length < PAGE_SIZE) break;
      continue;
    }
    checked += events.length;
    for (const e of events || []) {
      const { data: synced, error: syncError } = await s.rpc(
        "sync_event_lynk_lifecycle",
        { p_event_id: e.id },
      );
      if (syncError) {
        fail(e.id, "sync_event_lynk_lifecycle", syncError);
        continue;
      }
      if (synced && (synced as { ok?: boolean }).ok === false) {
        fail(e.id, "sync_event_lynk_lifecycle", synced);
        continue;
      }

      // A ticketed Sneaky Lynk event the host never started, or that ended
      // within 10 minutes of going live and was not restarted, is cancelled and
      // refunded (event_lynk_refund_due). event-cancel proves the no-show again
      // under the event lock before it moves money; an unfinished refund run
      // is resumed on every sweep until it reports done.
      const { data: due, error: dueError } = await s.rpc("event_lynk_refund_due", { p_event_id: e.id });
      if (dueError) {
        fail(e.id, "no-show check", dueError);
        continue;
      }
      if (due === "claim" || due === "resume") {
        const refund = await refundHostNoShow(e.id);
        if (!refund.ok) {
          fail(e.id, "host no-show refund", refund.error);
          if (due === "claim") continue;
        } else {
          if (due === "claim") changed++;
          if (refund.done) {
            const { error: doneError } = await s.rpc("complete_event_lynk_no_show_refund", { p_event_id: e.id });
            if (doneError) fail(e.id, "record refund complete", doneError);
          }
        }
        e.status = "cancelled";
      }

      const { data: room, error: roomError } = await s.from("video_rooms")
        .select("status,created_at,ends_at").eq("uuid", e.lynk_room_id).maybeSingle();
      if (roomError || !room) {
        fail(e.id, "read room", roomError || "Room missing");
        continue;
      }
      // A paid event's room runs on its tickets and schedule. Lift the host's
      // plan limits here as well as at start, so the plan's session length
      // cannot expire the room while ticket holders wait for the host.
      if (room.status === "open") {
        try {
          const limits = await applyPaidEventLynkLimits(s, e);
          if (limits.applied) room.ends_at = null;
        } catch (error) {
          fail(e.id, "paid event limits", error);
          continue;
        }
      }
      // The same shifted plan window guards wait, start, join and token refresh.
      // Treat the host as admitted here: this sweep only closes, never starts.
      try {
        await loadEventRoomDeadlines(s, [e]);
      } catch (error) {
        fail(e.id, "event room deadline", error);
        continue;
      }
      const decision = decideEventRoomAccess(
        { ...e, host_id: "" }, { organizer: true, ticket: false, invited: false },
        room, Date.now(), true,
      );
      if (!decision.ok && decision.detail.reason === "event_schedule_missing") {
        fail(e.id, "schedule", decision.message);
        continue;
      }
      if (!decision.ok) {
        const { data: didEnd, error: endError } = await s.rpc("expire_event_lynk_room", { p_event_id: e.id });
        if (endError) fail(e.id, "expire room", endError);
        else if (didEnd === true) changed++;
      }
    }
    cursor = ids[ids.length - 1];
    if (ids.length < PAGE_SIZE) break;
  }

  // After the loop, so each notice is judged against a lifecycle this sweep
  // has just synced: one whose room has ended is given up, not sent late.
  let noticesResumed = 0;
  let noticeQueueFailed = false;
  try {
    for (const eventId of await unfinishedEventLynkLiveNotices(s)) {
      noticesResumed++;
      try {
        const notice = await resumeEventLynkLiveNotice(s, eventId);
        if (notice.state === "sending" || notice.state === "failed") fail(eventId, "live notice", `left ${notice.state}`);
      } catch (error) {
        fail(eventId, "live notice", error);
      }
    }
  } catch (error) {
    noticeQueueFailed = true;
    console.error("[process-event-lynk-lifecycle] unfinished live notices could not be read:", error);
  }

  const ok = failed.length === 0 && !noticeQueueFailed;
  const body = { ok, checked, changed, failed, noticesResumed };
  return json(body, ok ? 200 : 500);
});
