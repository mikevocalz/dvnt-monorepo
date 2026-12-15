import { readSettlementSummary } from "../_shared/settlement-status.ts";
/**
 * Event Analytics Edge Function
 *
 * POST /event-analytics
 * Body:
 *   { event_id }                              → analytics summary
 *   { event_id, action: "attendees" }         → flat attendee list for CSV
 *
 * Both actions require the host or an accepted event administrator.
 *
 * The summary action returns:
 *   - revenue       : gross / dvnt fee / stripe fee / net cents (from event_financials)
 *   - tickets       : total, active, checked_in, refunded, void, transfer_pending
 *   - tiers         : per-tier sold/remaining/revenue
 *   - promoCodes    : code usage stats (top 5 by uses)
 *
 * The attendees action returns one row per ticket with denormalized buyer
 * info (username, email, name, tier, status, purchase amount, check-in
 * timestamp). Designed to be CSV-serialized client-side and shared.
 *
 * This function intentionally does NOT hit Stripe — all numbers come from
 * Supabase tables that are already maintained by webhooks + triggers, so
 * the response is fast and dependable even when Stripe is flaky.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.2";
import {
  verifySession,
  jsonResponse,
  errorResponse,
  optionsResponse,
} from "../_shared/verify-session.ts";

import { readAllRows } from "../_shared/read-all-rows.ts";
import { readMonthlyEventFees, selectedNyMonth } from "../_shared/monthly-event-fees.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return optionsResponse();
  if (req.method !== "POST") return errorResponse("Method not allowed", 405);

  let privateExport = false;
  try {
    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
    });

    const authId = await verifySession(supabase, req);
    if (!authId) return errorResponse("Unauthorized", 401);

    let body: { event_id?: string | number; action?: string; month?: string; include_phone?: boolean } = {};
    try {
      body = await req.json();
    } catch {
      return errorResponse("Invalid JSON body", 400);
    }

    const eventIdNum = Number(body.event_id);
    if (!Number.isSafeInteger(eventIdNum) || eventIdNum <= 0) {
      return errorResponse("event_id required", 400);
    }

    const action = (body.action || "summary").toString();
    privateExport = action === "attendees" && body.include_phone === true;

    // Host check — only the event owner can see analytics
    const { data: event, error: eventErr } = await supabase
      .from("events")
      .select("id, host_id, title")
      .eq("id", eventIdNum)
      .maybeSingle();

    if (eventErr) {
      console.error("[event-analytics] event lookup error:", eventErr);
      return errorResponse("Event lookup failed", 500);
    }
    if (!event) return errorResponse("Event not found", 404);

    const isHost = String(event.host_id) === String(authId);
    if (!isHost) {
      // Allow accepted co-organizers with admin role to view analytics
      const { data: coOrg } = await supabase
        .from("event_co_organizers")
        .select("role")
        .eq("event_id", eventIdNum)
        .eq("user_id", authId)
        .eq("accepted", true)
        .in("role", ["admin"])
        .maybeSingle();

      if (!coOrg) return errorResponse("Not your event", 403);
    }

    // Summary and exports must see the whole event, not PostgREST's first
    // response page. Cursor on the unique row id; never return a partial read.
    const readEventRows = async (table: string, columns: string, goingOnly = false) => {
      try {
        const data = await readAllRows(() => {
          let query = supabase.from(table).select(columns).eq("event_id", eventIdNum);
          if (goingOnly) query = query.eq("status", "going");
          return query;
        });
        return { data, error: null };
      } catch (error) {
        return { data: null, error };
      }
    };

    const issueOrder = (a: any, b: any) => String(a.created_at ?? "").localeCompare(String(b.created_at ?? "")) || String(a.id).localeCompare(String(b.id));

    // Browser spreadsheet opt-in only. Don't add phone numbers to the
    // existing native response. Read current contacts exclusively for ticket
    // holders already scoped to this event and checked against owner/admin.
    if (privateExport) {
      const ticketFields = "id, order_id, user_id, status, purchase_amount_cents, checked_in_at, created_at, guest_email, guest_phone, guest_phone_e164";
      let result = await readEventRows("tickets", ticketFields + ", ticket_type:ticket_types(name, price_cents)");
      if (result.error) result = await readEventRows("tickets", ticketFields);
      if (result.error) return errorResponse("Could not fetch attendees", 500);

      const rows: any[] = result.data ?? [];
      const ids = [...new Set(rows.map((row) => row.user_id).filter((id): id is string => typeof id === "string" && id.length > 0))];
      const profiles = new Map<string, { username?: string; first_name?: string; last_name?: string }>();
      const emails = new Map<string, string>();
      const phones = new Map<string, string>();
      for (let start = 0; start < ids.length; start += 100) {
        const batch = ids.slice(start, start + 100);
        const [publicProfiles, accounts, privateProfiles] = await Promise.all([
          supabase.from("users").select("auth_id, username, first_name, last_name").in("auth_id", batch),
          supabase.from("user").select("id, email").in("id", batch),
          supabase.from("user_private_profile").select("auth_id, phone_e164").in("auth_id", batch),
        ]);
        // Don't silently return a misleading partial roster or leak query values
        // through database error bodies/logs.
        if (publicProfiles.error || accounts.error || privateProfiles.error) return errorResponse("Could not fetch attendee contacts", 500);
        const requested = new Set(batch);
        for (const profile of publicProfiles.data ?? []) {
          if (requested.has(profile.auth_id)) profiles.set(profile.auth_id, profile);
        }
        for (const account of accounts.data ?? []) {
          if (requested.has(account.id) && typeof account.email === "string") emails.set(account.id, account.email);
        }
        for (const profile of privateProfiles.data ?? []) {
          if (requested.has(profile.auth_id) && typeof profile.phone_e164 === "string") {
            phones.set(profile.auth_id, profile.phone_e164);
          }
        }
      }

      // New checkout captures guest handles in a service-only table. Never
      // join it into public ticket rows or match to a registered holder.
      const normalizeEmail = (value: unknown) => typeof value === "string" ? value.trim().toLowerCase() : "";
      const guests = new Map(rows.filter((row) => row.user_id == null && row.order_id && normalizeEmail(row.guest_email))
        .map((row) => [String(row.id), row]));
      const guestIds = [...guests.keys()];
      const guestContacts = new Map<string, { guest_username: string | null; guest_phone: string | null }>();
      for (let start = 0; start < guestIds.length; start += 100) {
        const batch = guestIds.slice(start, start + 100);
        const { data, error } = await supabase.from("web_ticket_guest_contacts")
          .select("ticket_id, order_id, guest_email, guest_username, guest_phone").in("ticket_id", batch);
        if (error) {
          // Edge-first rollout and rollback may temporarily have the old schema.
          if (start === 0 && (error.code === "42P01" || error.code === "PGRST205") &&
              error.message.includes("web_ticket_guest_contacts")) break;
          return errorResponse("Could not fetch attendee contacts", 500);
        }
        const requested = new Set(batch);
        for (const contact of data ?? []) {
          const ticket = guests.get(contact.ticket_id);
          if (requested.has(contact.ticket_id) && ticket &&
              ticket.order_id === contact.order_id &&
              normalizeEmail(ticket.guest_email) === normalizeEmail(contact.guest_email)) {
            guestContacts.set(contact.ticket_id, contact);
          }
        }
      }

      const attendees = rows.sort(issueOrder).map((ticket) => {
        const member = ticket.user_id == null ? undefined : profiles.get(ticket.user_id);
        const isGuest = ticket.user_id == null;
        const guestContact = isGuest ? guestContacts.get(String(ticket.id)) : undefined;
        const historicalE164 = typeof ticket.guest_phone_e164 === "string" &&
          /^\+[1-9][0-9]{7,14}$/.test(ticket.guest_phone_e164) ? ticket.guest_phone_e164 : null;
        const tier = Array.isArray(ticket.ticket_type) ? ticket.ticket_type[0] : ticket.ticket_type;
        return {
          ticketId: String(ticket.id),
          buyerUsername: isGuest ? guestContact?.guest_username ?? null : member?.username ?? null,
          buyerEmail: isGuest ? ticket.guest_email ?? null : emails.get(ticket.user_id) ?? null,
          buyerPhone: isGuest ? guestContact?.guest_phone || historicalE164 || ticket.guest_phone || null : phones.get(ticket.user_id) ?? null,
          buyerName: [member?.first_name, member?.last_name].filter(Boolean).join(" ") || null,
          tierName: tier?.name ?? null,
          tierPriceCents: tier?.price_cents == null ? null : Number(tier.price_cents),
          status: ticket.status,
          purchaseAmountCents: Number(ticket.purchase_amount_cents || 0),
          checkedInAt: ticket.checked_in_at ?? null,
          createdAt: ticket.created_at,
        };
      });
      const response = jsonResponse({ ok: true, eventId: String(eventIdNum), title: event.title || "", includesPhone: true, attendees });
      response.headers.set("Cache-Control", "no-store");
      return response;
    }

    // ── action: attendees ────────────────────────────────────
    // Returns the flat attendee list for CSV export. Joined with the
    // user + ticket_type tables so the host gets human-readable rows
    // without an N+1 client-side merge.
    if (action === "attendees") {
      const { data: attendeeRows, error: attendeeErr } = await readEventRows("tickets",
          `
          id,
          status,
          purchase_amount_cents,
          checked_in_at,
          created_at,
          guest_email,
          ticket_type:ticket_types(name, price_cents),
          buyer:users!tickets_user_id_fkey(username, email, first_name, last_name)
        `,
        );

      if (attendeeErr) {
        // Fall back to a narrower select if the join shape is missing
        // (e.g. older databases where the FK alias is named differently).
        console.warn(
          "[event-analytics] attendees join failed, retrying narrow select:",
          attendeeErr,
        );
        const { data: narrow, error: narrowErr } = await readEventRows("tickets",
          "id, user_id, status, purchase_amount_cents, checked_in_at, created_at, ticket_type_id, guest_email");
        if (narrowErr) {
          console.error("[event-analytics] attendees narrow select:", narrowErr);
          return errorResponse("Could not fetch attendees", 500);
        }
        return jsonResponse({
          ok: true,
          eventId: String(eventIdNum),
          title: event.title || "",
          attendees: (narrow || []).sort(issueOrder).map((t: any) => ({
            ticketId: String(t.id),
            buyerUsername: null,
            buyerEmail: t.guest_email ?? null,
            buyerName: null,
            tierName: null,
            tierPriceCents: null,
            status: t.status,
            purchaseAmountCents: Number(t.purchase_amount_cents || 0),
            checkedInAt: t.checked_in_at ?? null,
            createdAt: t.created_at,
          })),
        });
      }

      const attendees = (attendeeRows || []).sort(issueOrder).map((t: any) => {
        const buyer = Array.isArray(t.buyer) ? t.buyer[0] : t.buyer;
        const tier = Array.isArray(t.ticket_type)
          ? t.ticket_type[0]
          : t.ticket_type;
        const fullName =
          buyer?.first_name && buyer?.last_name
            ? `${buyer.first_name} ${buyer.last_name}`
            : (buyer?.first_name ?? buyer?.last_name ?? null);
        return {
          ticketId: String(t.id),
          buyerUsername: buyer?.username ?? null,
          buyerEmail: buyer?.email ?? t.guest_email ?? null,
          buyerName: fullName,
          tierName: tier?.name ?? null,
          tierPriceCents: tier?.price_cents == null ? null : Number(tier.price_cents),
          status: t.status,
          purchaseAmountCents: Number(t.purchase_amount_cents || 0),
          checkedInAt: t.checked_in_at ?? null,
          createdAt: t.created_at,
        };
      });

      return jsonResponse({
        ok: true,
        eventId: String(eventIdNum),
        title: event.title || "",
        attendees,
      });
    }

    // ── default action: summary ─────────────────────────────
    // Reject invalid input separately from a temporarily unavailable ledger.
    try {
      selectedNyMonth(body.month);
    } catch {
      return errorResponse("Invalid or future accounting month", 400);
    }

    // The reads below are independent — run them in parallel so
    // the dashboard paints at max(latency) instead of sum(latency).
    const [
      financialsRes,
      ticketsRes,
      rsvpRes,
      tierRes,
      promoRes,
    ] = await Promise.all([
      supabase
        .from("event_financials")
        .select(
          "gross_cents, refunds_cents, dvnt_fee_cents, stripe_fee_cents, net_cents, calculated_at",
        )
        .eq("event_id", eventIdNum)
        .maybeSingle(),
      readEventRows("tickets", "id, user_id, ticket_type_id, status, checked_in_at, purchase_amount_cents"),
      readEventRows("event_rsvps", "id,user_id,status", true),
      readEventRows("ticket_types", "id, name, price_cents, quantity_total, quantity_sold, is_active"),
      supabase
        .from("promo_codes")
        .select("id, code, discount_type, discount_value, uses_count, max_uses")
        .eq("event_id", eventIdNum)
        .order("uses_count", { ascending: false })
        .limit(5),
    ]);

    const financials = financialsRes.data;
    const { data: ticketRows, error: ticketsErr } = ticketsRes;
    const { data: rsvpRows, error: rsvpErr } = rsvpRes;
    const { data: tierRows } = tierRes;
    const { data: promoRows } = promoRes;

    // Monthly platform fees are a separate, read-only order ledger. Never
    // replace the organizer net/payout with the developer after-Stripe amount.
    let monthlyPlatformFees: Awaited<ReturnType<typeof readMonthlyEventFees>> | null = null;
    try {
      monthlyPlatformFees = await readMonthlyEventFees(supabase, eventIdNum, body.month);
    } catch (error) {
      console.error("[event-analytics] monthly fee ledger unavailable:", error);
      // A missing processing fee or failed order read must not hide attendance,
      // tiers or lifetime analytics. Null means unavailable, never zero fees.
    }

    const revenue = {
      grossCents: Number(financials?.gross_cents ?? 0),
      refundsCents: Number(financials?.refunds_cents ?? 0),
      dvntFeeCents: Number(financials?.dvnt_fee_cents ?? 0),
      stripeFeeCents: Number(financials?.stripe_fee_cents ?? 0),
      netCents: Number(financials?.net_cents ?? 0),
      calculatedAt: financials?.calculated_at ?? null,
    };

    if (financialsRes.error || tierRes.error || promoRes.error) {
      console.error("[event-analytics] summary lookup failed");
      return errorResponse("Event analytics unavailable", 500);
    }
    if (ticketsErr || rsvpErr) {
      console.error("[event-analytics] attendance stats error:", ticketsErr || rsvpErr);
      return errorResponse("Attendance stats failed", 500);
    }

    const tickets = ticketRows || [];
    const goingRsvps = rsvpRows || [];
    // A ticket counts as checked-in if EITHER checked_in_at is set OR the
    // status is "scanned" — some code paths set only one.
    let checkedIn = 0;
    let active = 0;
    let refunded = 0;
    let voidCount = 0;
    let transferPending = 0;
    for (const t of tickets) {
      const isCheckedIn = t.checked_in_at != null || t.status === "scanned";
      if (isCheckedIn) checkedIn++;
      if (t.status === "active" && !isCheckedIn) active++;
      if (t.status === "refunded") refunded++;
      if (t.status === "void") voidCount++;
      if (t.status === "transfer_pending" && !isCheckedIn) transferPending++;
    }
    const ticketStats = {
      total: tickets.length,
      active,
      checkedIn,
      refunded,
      void: voidCount,
      transferPending,
    };

    // Host-only attendance breakdown. Public surfaces continue to show one
    // "going" total; organizers get the source split here.
    const validStatuses = new Set(["active", "scanned", "transfer_pending"]);
    const validTickets = tickets.filter((t: any) => validStatuses.has(t.status));
    const validTicketUserIds = new Set(
      validTickets
        .map((t: any) => typeof t.user_id === "string" ? t.user_id : null)
        .filter(Boolean),
    );
    const paidTicketCount = validTickets.filter(
      (t: any) => Number(t.purchase_amount_cents || 0) > 0,
    ).length;
    const rsvpCount = goingRsvps.length;
    const rsvpOnlyCount = goingRsvps.filter(
      (r: any) => !validTicketUserIds.has(r.user_id),
    ).length;
    const attendanceBreakdown = {
      rsvp: rsvpCount,
      paid: paidTicketCount,
      total: validTickets.length + rsvpOnlyCount,
    };

    // ── 3. Per-tier breakdown ──
    const tierRevenueCentsById = new Map<string, number>();
    for (const t of tickets) {
      const key = String(t.ticket_type_id);
      const prev = tierRevenueCentsById.get(key) ?? 0;
      tierRevenueCentsById.set(
        key,
        prev + Number(t.purchase_amount_cents || 0),
      );
    }

    const tiers = (tierRows || []).sort((a: any, b: any) => Number(a.price_cents || 0) - Number(b.price_cents || 0)).map((t: any) => {
      const quantityTotal = Number(t.quantity_total || 0);
      const quantitySold = Number(t.quantity_sold || 0);
      const remaining = Math.max(0, quantityTotal - quantitySold);
      const percentSold =
        quantityTotal > 0
          ? Math.min(100, Math.round((quantitySold / quantityTotal) * 100))
          : 0;
      return {
        id: String(t.id),
        name: t.name,
        priceCents: Number(t.price_cents || 0),
        quantityTotal,
        quantitySold,
        remaining,
        percentSold,
        revenueCents: tierRevenueCentsById.get(String(t.id)) ?? 0,
        isActive: t.is_active !== false,
      };
    });

    // ── 4. Promo codes (top 5 by uses) ──
    const promoCodes = (promoRows || []).map((p: any) => ({
      id: String(p.id),
      code: p.code,
      discountType: p.discount_type,
      discountValue: Number(p.discount_value || 0),
      usesCount: Number(p.uses_count || 0),
      maxUses: p.max_uses == null ? null : Number(p.max_uses),
    }));

    return jsonResponse({
      ok: true,
      eventId: String(eventIdNum),
      title: event.title || "",
      revenue,
      monthlyPlatformFees,
      settlement: await readSettlementSummary(supabase, authId, eventIdNum),
      ticketStats,
      attendanceBreakdown,
      tiers,
      promoCodes,
    });
  } catch (err: any) {
    if (privateExport) return errorResponse("Could not fetch attendees", 500);
    console.error("[event-analytics] Unexpected error:", err);
    return errorResponse("Internal error", 500);
  }
});
