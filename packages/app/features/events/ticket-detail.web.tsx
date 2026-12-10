"use client";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { defaultTicketTypeName, ticketCategoryLabel } from "@dvnt/app/lib/tickets/ticket-category";

/**
 * Ticket Detail — web (port of native `app/(protected)/ticket/[id].tsx`).
 *
 * Law 1 (data wiring is sacred): the ticket comes from the EXACT native hook
 * `useMyTicketForEvent(eventId)` (with `useTicketStore` fallback for freshly
 * RSVPed tickets), upgrade tiers from `ticketTypesApi.getByEvent`, the pending
 * outgoing transfer from `ticketsApi.getPendingTransfers()`, and every action
 * routes through the same `ticketsApi` mutations native uses —
 * `initiateTransfer` (send), `acceptTransfer`/`declineTransfer` (handled on
 * my-tickets), `cancelTransfer` (cancel), `requestRefund`/`requestLineRefund`.
 * Upgrade navigates to `/feed/ticket/upgrade/{id}`.
 *
 * Law 3: raw semantic HTML + Tailwind only (NativeWind interop off). No View/Text.
 * Avatars/thumbs are rounded squares; status uses pills like native.
 *
 * QR on web: native renders react-native-qrcode-svg (native only). Here we
 * generate a data url with the installed `qrcode` package and render <img>.
 *
 * Transient UI (transfer dialog, QR data url, per-action states) lives in a tiny
 * Zustand store (`ticket-detail-ui-store`) — never useState.
 */

import { useCallback, useEffect, useMemo, useRef } from "react";
import { useParams } from "solito/navigation";
import { useRouter } from "solito/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore — `qrcode` ships without bundled types in this monorepo.
import QRCode from "qrcode";
import {
  ArrowLeft,
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  Crown,
  Gem,
  Hash,
  Lock,
  MapPin,
  Send,
  Share2,
  Shield,
  ShieldCheck,
  Shirt,
  Sparkles,
  Star,
  Ticket as TicketIcon,
  RotateCcw,
  User as UserIcon,
  TicketX,
  WifiOff,
  XCircle,
} from "lucide-react";
import { Dialog } from "@dvnt/ui";
import {
  useTicketRoute,
  useTicketViewerId,
  useTicketViewerAuthId,
  useTicketTypes,
} from "@dvnt/app/lib/hooks/use-tickets";
import { ticketsApi, type TicketRecord } from "@dvnt/app/lib/api/tickets";
import { getTicketSelfServiceAction, ticketSelfServiceCopy } from "@dvnt/app/lib/tickets/self-service-action";
import { formatEventClock, formatEventDay } from "@dvnt/app/lib/events/event-time";
import { resolveTicketDetailPurchases, ticketServicePurchaseHref } from "@dvnt/app/lib/tickets/ticket-detail-purchases";
import { addonsApi, type OrderAddonRecord } from "@dvnt/app/lib/api/addons";
import { formatCents } from "@dvnt/app/lib/stripe/fee-calculator";
import {
  REFUND_REASON,
  REFUND_TIMING,
  REFUND_TITLE,
} from "@dvnt/app/lib/tickets/refund-notice";
import { useTicketStore } from "@dvnt/app/lib/stores/ticket-store";
import type {
  Ticket,
  TicketTierLevel,
} from "@dvnt/app/lib/stores/ticket-store";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useSearchUsers } from "@dvnt/app/lib/hooks/use-search";
import { confirmPendingTransfer } from "@dvnt/app/lib/tickets/transfer-cache";
import { qk } from "@dvnt/app/lib/query/keys";
import { useEventRealtime } from "@dvnt/app/lib/hooks/use-event-realtime";
import { useSetAttendeeName, useTransferSender } from "@dvnt/app/lib/hooks/use-tickets";
import { useTicketDetailUIStore } from "@dvnt/app/lib/stores/ticket-detail-ui-store";

const CDN_URL =
  process.env.NEXT_PUBLIC_BUNNY_CDN_URL ||
  process.env.EXPO_PUBLIC_BUNNY_CDN_URL ||
  "https://dvnt.b-cdn.net";

function resolveImageUrl(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src.startsWith("http")) return src;
  return `${CDN_URL}/${src}`;
}

const TIER_ACCENT: Record<TicketTierLevel, string> = {
  free: semantic.info,
  ga: "#34A2DF",
  vip: palette.violet,
  table: palette.magenta,
};

const TIER_CONFIG: Record<
  TicketTierLevel,
  { label: string; badgeBg: string; Icon: typeof Crown }
> = {
  free: { label: "FREE", badgeBg: tokenAlpha(semantic.info, 0.15), Icon: TicketIcon },
  ga: { label: "GENERAL", badgeBg: "rgba(52,162,223,0.15)", Icon: Star },
  vip: { label: "VIP", badgeBg: tokenAlpha(palette.violet, 0.18), Icon: Crown },
  table: { label: "TABLE", badgeBg: "rgba(255,91,252,0.18)", Icon: Gem },
};

/** Map a DB TicketRecord → the Ticket shape used by UI (verbatim from native). */
function dbToTicket(rec: TicketRecord): Ticket {
  const normalizedTierName = (rec.ticket_type_name || "").toLowerCase();
  return {
    id: rec.id,
    eventId: String(rec.event_id),
    userId: rec.user_id,
    paid: (rec.purchase_amount_cents ?? 0) > 0,
    status:
      rec.status === "active"
        ? "valid"
        : rec.status === "scanned"
          ? "checked_in"
          : rec.status === "refunded"
            ? "refunded"
            : rec.status === "void"
              ? "revoked"
            : rec.status === "transfer_pending"
              ? "transfer_pending"
              : "expired",
    checkedInAt: rec.checked_in_at ?? undefined,
    qrToken: rec.qr_token,
    tier: (normalizedTierName.includes("vip")
      ? "vip"
      : normalizedTierName.includes("table")
        ? "table"
        : (rec.purchase_amount_cents ?? 0) === 0
          ? "free"
          : "ga") as TicketTierLevel,
    tierName: rec.ticket_type_name || defaultTicketTypeName(rec.category),
    eventTitle: rec.event_title || "",
    eventDate: rec.event_date || "",
    eventTz: rec.event_tz ?? null,
    eventIsOnline: rec.event_is_online ?? false,
    eventLocation: rec.event_location || "",
    eventImage: rec.event_image || "",
    transferable: true,
  };
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function TicketDetailScreen() {
  const params = useParams<{ id: string | string[] }>();
  const router = useRouter();
  const queryClient = useQueryClient();
  const showToast = useUIStore((s) => s.showToast);

  const rawId = params?.id;
  const routeId = Array.isArray(rawId) ? (rawId[0] ?? "") : (rawId ?? "");

  const viewerId = useTicketViewerId();
  const viewerAuthId = useTicketViewerAuthId();
  /**
   * Same identity rule as native: a uuid names one credential, an integer is an
   * event id that resolves to the group. `useMyTicketForEvent` returned
   * `tickets[0]`, so with two passes on one event the pass on screen could
   * change on any refetch.
   */
  const route = useTicketRoute(rawId);
  const isLoading = route.isLoading;
  // A failed read is NOT a missing ticket. Reading only `isLoading` meant a
  // 500, a dropped connection or an expired session all rendered "Ticket Not
  // Found · This ticket may have been removed" — to someone standing in a
  // queue holding a valid pass. Native already says the opposite, and says it
  // for the right reason: the pass is safe, the network is not.
  const isReadFailure = route.isError;
  const dbTicket =
    route.resolution.kind === "ticket" ? route.resolution.ticket : undefined;
  const storeTicket = useTicketStore((s) => s.getTicketByEventId(routeId));
  const ticket: Ticket | undefined = route.resolution.kind === "group"
    ? undefined
    : dbTicket
      ? dbToTicket(dbTicket)
      : storeTicket;
  // Door time in the venue's zone with its abbreviation ("8:00 PM PDT").
  const ticketZone = {
    eventTz: ticket?.eventTz ?? null,
    isOnline: ticket?.eventIsOnline ?? false,
  };

  /**
   * This route takes EITHER a ticket uuid or an event id — My Tickets links by
   * ticket, so in practice it is almost always a uuid. `eventId` used to be the
   * raw route param, which meant every event-keyed thing on this screen was
   * handed a ticket id: "View event" and the add-ons card opened
   * /feed/events/<uuid> ("Event not found"), the upgrade link pointed at
   * nothing, the add-ons query asked about an event that does not exist, and
   * realtime subscribed to it.
   *
   * `useTicketRoute` already resolves this — native has been reading
   * `route.eventId` all along. Web just never asked it.
   */
  const eventId = route.eventId ?? ticket?.eventId ?? "";

  // Phase 2 — the wallet ticket reflects live event changes (time/venue/cancel)
  // the holder is staring at, no manual refresh.
  useEventRealtime(eventId);

  // ── Transient UI (Zustand, never useState) ──
  const qrDataUrl = useTicketDetailUIStore((s) => s.qrDataUrl);
  const setQrDataUrl = useTicketDetailUIStore((s) => s.setQrDataUrl);
  const showTransferModal = useTicketDetailUIStore((s) => s.showTransferModal);
  const setShowTransferModal = useTicketDetailUIStore(
    (s) => s.setShowTransferModal,
  );
  const transferQuery = useTicketDetailUIStore((s) => s.transferQuery);
  const setTransferQuery = useTicketDetailUIStore((s) => s.setTransferQuery);
  const transferState = useTicketDetailUIStore((s) => s.transferState);
  const setTransferState = useTicketDetailUIStore((s) => s.setTransferState);
  const shareState = useTicketDetailUIStore((s) => s.shareState);
  const setShareState = useTicketDetailUIStore((s) => s.setShareState);
  const cancelingTransfer = useTicketDetailUIStore((s) => s.cancelingTransfer);
  const setCancelingTransfer = useTicketDetailUIStore(
    (s) => s.setCancelingTransfer,
  );
  const refundStep = useTicketDetailUIStore((s) => s.refundStep);
  const setRefundStep = useTicketDetailUIStore((s) => s.setRefundStep);
  const resetUI = useTicketDetailUIStore((s) => s.reset);

  // Reset transient UI when the event changes / on unmount.
  useEffect(() => {
    resetUI();
    return () => resetUI();
  }, [routeId, viewerId, resetUI]);

  // ── Generate QR data url from the token (async → Zustand field) ──
  const qrToken = ticket?.qrToken || "";
  useEffect(() => {
    let cancelled = false;
    if (!qrToken) {
      setQrDataUrl(null);
      return;
    }
    (
      QRCode as unknown as {
        toDataURL: (
          text: string,
          opts?: { width?: number; margin?: number },
        ) => Promise<string>;
      }
    )
      .toDataURL(qrToken, { width: 320, margin: 1 })
      .then((url: string) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [qrToken, setQrDataUrl]);

  // Services are separate purchases, never price-based admission upgrades.
  const { data: purchaseTiers = [] } = useTicketTypes(eventId);
  const { upgrades: upgradeTiers, services: serviceTiers, canBuyMore } = resolveTicketDetailPurchases({
    ticket: dbTicket, tiers: purchaseTiers,
    tickets: route.resolution.kind === "ticket" ? route.resolution.group : [],
    viewerId, viewerAuthId,
  });

  // ── Owned add-ons (WS-3) — order_addons via RLS owner read. Holder-side
  //    display only: fulfillment/redeemed state + door QR for redeemables.
  const addonViewerId = useTicketViewerId();
  const { data: myAddons = [] } = useQuery<OrderAddonRecord[]>({
    // Viewer-scoped like every qk.tickets.* key. Without it a logout/login in
    // the same tab let member B read member A's add-ons — and OwnedAddonRow
    // renders addon.qr_token as a scannable code.
    queryKey: ["my-order-addons", addonViewerId, eventId],
    enabled: !!eventId,
    staleTime: 30 * 1000,
    queryFn: () => addonsApi.getMyAddonsForEvent(eventId),
  });

  // ── Pending outgoing transfer (for Cancel CTA) ──
  const { data: pendingTransfers, isError: transferStatusError, refetch: retryTransferStatus } = useQuery({
    queryKey: ["ticket-transfers", "outgoing", dbTicket?.id ?? ""],
    queryFn: () => ticketsApi.getPendingTransfers(),
    enabled: !!dbTicket?.id && dbTicket?.status === "transfer_pending",
    staleTime: 10 * 1000,
  });
  const outgoingTransfer = useMemo(() => {
    if (!pendingTransfers?.outgoing || !dbTicket?.id) return null;
    return (
      pendingTransfers.outgoing.find(
        (t: any) => String(t.ticket_id) === String(dbTicket.id),
      ) ?? null
    );
  }, [pendingTransfers, dbTicket?.id]);

  const handleCancelTransfer = useCallback(async () => {
    if (!outgoingTransfer?.id || cancelingTransfer) return;
    setCancelingTransfer(true);
    try {
      const res = await ticketsApi.cancelTransfer(String(outgoingTransfer.id));
      if (res.error) {
        showToast("error", "Couldn't cancel", res.error);
        return;
      }
      showToast("success", "Transfer canceled", "Your ticket is back to you.");
      await queryClient.invalidateQueries({
        queryKey: qk.tickets.forEvent(viewerId, eventId),
      });
      await queryClient.invalidateQueries({
        queryKey: ["ticket-transfers", "outgoing"],
      });
    } catch (err: any) {
      showToast(
        "error",
        "Couldn't cancel",
        err?.message || "Try again in a moment.",
      );
    } finally {
      setCancelingTransfer(false);
    }
  }, [
    outgoingTransfer?.id,
    cancelingTransfer,
    setCancelingTransfer,
    showToast,
    queryClient,
    eventId,
  ]);

  // Server eligibility includes original buyer, actual paid amount and policy.
  const selfServiceAction = getTicketSelfServiceAction(dbTicket);
  const actionCopy = ticketSelfServiceCopy(selfServiceAction, dbTicket?.category);
  const actionIdentity = `${viewerId}:${dbTicket?.id ?? ""}`;
  const currentActionIdentity = useRef(actionIdentity);
  currentActionIdentity.current = actionIdentity;
  const actionInFlight = useRef<Set<string>>(new Set());
  useEffect(() => {
    currentActionIdentity.current = actionIdentity;
    setRefundStep("idle");
    return () => { currentActionIdentity.current = ""; };
  }, [actionIdentity, setRefundStep]);

  const handleRefund = useCallback(async () => {
    const action = getTicketSelfServiceAction(dbTicket);
    if (!dbTicket?.id || !action || actionInFlight.current.has(actionIdentity)) return;
    actionInFlight.current.add(actionIdentity);
    setRefundStep("loading");
    const copy = ticketSelfServiceCopy(action, dbTicket.category);
    try {
      const res = action === "cancel_free"
        ? await ticketsApi.cancelFreeTicket(dbTicket.id)
        : action === "refund_line"
          ? await ticketsApi.requestLineRefund({
              cartId: dbTicket.cart_id!,
              lineItemId: dbTicket.cart_line_item_id!,
            })
          : await ticketsApi.requestRefund(dbTicket.id);
      if (!res || typeof res !== "object" || !("ok" in res) || res.ok !== true || ("error" in res && res.error)) {
        throw new Error(res && typeof res === "object" && "error" in res && res.error ? res.error : "The action could not be confirmed. Please try again.");
      }
      // A completed request must not dismiss or toast over another ticket/account.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.tickets.forEvent(viewerId, eventId) }),
        queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) }),
        queryClient.invalidateQueries({ queryKey: ["events"] }),
      ]);
      if (currentActionIdentity.current !== actionIdentity) return;
      showToast("success", copy.successTitle, ("message" in res && res.message) || copy.successMessage);
      setRefundStep("idle");
      router.back();
    } catch (err: any) {
      if (currentActionIdentity.current !== actionIdentity) return;
      setRefundStep("confirm");
      showToast("error", copy.errorTitle, err?.message || "Try again in a moment.");
    } finally {
      actionInFlight.current.delete(actionIdentity);
    }
  }, [dbTicket, actionIdentity, viewerId, setRefundStep, showToast, queryClient, eventId, router]);

  // ── Share ──
  const handleShare = useCallback(async () => {
    if (!ticket || shareState === "loading") return;
    setShareState("loading");
    const shareUrl =
      typeof window !== "undefined" ? window.location.href : "";
    const text = `My ticket for ${ticket.eventTitle || "an event"} on DVNT`;
    try {
      if (typeof navigator !== "undefined" && (navigator as any).share) {
        await (navigator as any).share({
          title: ticket.eventTitle || "DVNT Ticket",
          text,
          url: shareUrl,
        });
      } else if (
        typeof navigator !== "undefined" &&
        navigator.clipboard?.writeText
      ) {
        await navigator.clipboard.writeText(shareUrl);
        showToast("success", "Link copied", "Ticket link copied to clipboard");
      }
      setShareState("idle");
    } catch {
      setShareState("idle");
    }
  }, [ticket, shareState, setShareState, showToast]);

  // ── Calendar (download .ics) ──
  const handleCalendar = useCallback(() => {
    if (!ticket?.eventDate) return;
    const start = new Date(ticket.eventDate);
    if (Number.isNaN(start.getTime())) return;
    const end = new Date(start.getTime() + 3 * 60 * 60 * 1000);
    const fmt = (d: Date) =>
      d.toISOString().replace(/[-:]/g, "").split(".")[0] + "Z";
    const ics = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//DVNT//Ticket//EN",
      "BEGIN:VEVENT",
      `UID:${ticket.id}@dvnt`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${ticket.eventTitle || "DVNT Event"}`,
      ticket.eventLocation ? `LOCATION:${ticket.eventLocation}` : "",
      "END:VEVENT",
      "END:VCALENDAR",
    ]
      .filter(Boolean)
      .join("\r\n");
    const blob = new Blob([ics], { type: "text/calendar" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${(ticket.eventTitle || "event").replace(/\s+/g, "-")}.ics`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("success", "Calendar", "Event downloaded to your calendar");
  }, [ticket, showToast]);

  // ── Transfer (send) — search + initiate ──
  const { data: transferSearchData, isFetching: isSearchingUsers } =
    useSearchUsers(transferQuery);
  const transferResults: any[] = transferSearchData?.docs ?? [];

  const transferInFlight = useRef(false);
  const transferScope = useRef<object | null>(null);
  useEffect(() => {
    transferScope.current = {};
    return () => {
      transferScope.current = null;
    };
  }, [ticket?.id, viewerId]);

  const handleTransferToUser = useCallback(
    async (recipientUsername: string) => {
      if (!recipientUsername || !ticket || transferInFlight.current) return;
      transferInFlight.current = true;
      // Supersede any previous attempt's delayed UI reset.
      const scope = {};
      transferScope.current = scope;
      const isCurrent = () => scope !== null && transferScope.current === scope;
      try {
        setShowTransferModal(false);
        setTransferState("loading");
        const result = await ticketsApi.initiateTransfer(
          ticket.id,
          recipientUsername,
        );
        if (result.transfer_id && !result.error) {
          await confirmPendingTransfer(
            queryClient,
            viewerId,
            ticket.id,
            eventId,
          );
        }
        if (!isCurrent()) return;
        if (result.error || !result.transfer_id) {
          setTransferState("error");
          showToast(
            "error",
            "Transfer Failed",
            result.error ??
              "Transfer could not be confirmed. Refresh your tickets before trying again.",
          );
          setTimeout(() => {
            if (isCurrent()) setTransferState("idle");
          }, 3000);
        } else {
          setTransferState("success");
          showToast(
            "success",
            "Transfer Initiated",
            `Waiting for @${recipientUsername} to accept (expires in 24h)`,
          );
          setTimeout(() => {
            if (isCurrent()) setTransferState("idle");
          }, 3000);
        }
      } catch {
        if (isCurrent()) {
          setTransferState("error");
          showToast(
            "error",
            "Transfer Failed",
            "Transfer could not be confirmed. Refresh your tickets before trying again.",
          );
        }
      } finally {
        transferInFlight.current = false;
      }
    },
    [
      ticket,
      setShowTransferModal,
      setTransferState,
      showToast,
      queryClient,
      eventId,
      viewerId,
    ],
  );

  // ── Loading ──
  // ── Hooks live ABOVE every early return ──
  // These were added below them, which is React error #310: the loading and
  // not-found branches ran six fewer hooks than the full render, so the first
  // successful render threw "Rendered more hooks than during the previous
  // render" and the ticket screen went blank in production. `dbTicket` is
  // optional here by design — each of these tolerates undefined.
  const transferSender = useTransferSender(dbTicket?.transferred_from);
  const editingName = useTicketDetailUIStore((st) => st.editingName);
  const setEditingName = useTicketDetailUIStore((st) => st.setEditingName);
  const nameDraft = useTicketDetailUIStore((st) => st.nameDraft);
  const setNameDraft = useTicketDetailUIStore((st) => st.setNameDraft);
  const setAttendeeName = useSetAttendeeName(
    dbTicket?.event_id != null ? String(dbTicket.event_id) : undefined,
  );

  if (isLoading && !ticket) {
    return (
      <div className="min-h-[100dvh] bg-ink text-white">
        <div className="mx-auto w-full max-w-xl px-4 py-6">
          <div className="h-64 animate-pulse rounded-3xl border border-white/8 bg-white/4" />
          <div className="mt-6 h-72 animate-pulse rounded-3xl border border-white/8 bg-white/4" />
        </div>
      </div>
    );
  }

  // Event-id links (notifications, push and calendar) can name several
  // owned passes. Make the viewer choose a credential, just like native.
  // This must precede the missing-ticket branch and any legacy store pass.
  if (route.resolution.kind === "group") {
    const passes = route.resolution.group;
    return (
      <div className="min-h-[100dvh] bg-ink text-white">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur">
          <button onClick={() => router.back()} aria-label="Back" className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95">
            <ArrowLeft size={18} color={semantic.text} />
          </button>
          <h1 className="flex-1 text-[17px] font-semibold">Your tickets</h1>
        </div>
        <div className="mx-auto w-full max-w-xl px-5 py-8">
          <h2 className="text-2xl font-bold">{passes[0].event_title || "Your passes"}</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/60">
            You have {passes.length} passes for this event. Choose the one to show at the door or transfer.
          </p>
          <div className="mt-6 space-y-3">
            {passes.map((pass, index) => {
              const label = pass.category === "coat_check" ? "Coat check" : pass.ticket_type_name || ticketCategoryLabel(pass.category);
              const status = pass.status === "active" ? "Ready to scan"
                : pass.status === "scanned" ? "Already used"
                : pass.status === "transfer_pending" ? "Transfer pending"
                : pass.status === "void" ? "Cancelled"
                : pass.status === "refunded" ? "Refunded" : pass.status;
              return (
                <button key={pass.id} onClick={() => router.replace(`/feed/ticket/${pass.id}`)}
                  aria-label={`Ticket ${index + 1} of ${passes.length}: ${label}, ${status}`}
                  className="flex w-full items-center gap-4 rounded-2xl border border-white/10 bg-white/4 p-4 text-left transition-colors hover:bg-white/8 focus-visible:outline focus-visible:outline-2 focus-visible:outline-cyan-400">
                  <TicketIcon size={24} className="shrink-0 text-cyan-400" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-medium text-white/50">Ticket {index + 1} of {passes.length}</p>
                    <p className="mt-1 font-semibold">{label}</p>
                    {pass.attendee_name && <p className="mt-1 break-words text-sm text-white/70">{pass.attendee_name}</p>}
                    <p className="mt-1 text-sm text-white/60">{status}</p>
                  </div>
                  <ChevronRight size={18} className="shrink-0 text-white/40" />
                </button>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // ── Not found ──
  if (!ticket) {
    return (
      <div className="min-h-[100dvh] bg-ink text-white">
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur">
          <button
            onClick={() => router.back()}
            aria-label="Back"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
          >
            <ArrowLeft size={18} color={semantic.text} />
          </button>
          <h1 className="flex-1 text-[17px] font-semibold">Ticket</h1>
        </div>
        <div className="flex flex-col items-center justify-center px-8 py-32 text-center">
          {isReadFailure ? (
            <>
              <WifiOff size={56} color="rgba(255,255,255,0.2)" />
              <p className="mt-4 text-xl font-bold text-white">
                Your pass is safe
              </p>
              <p className="mt-1 max-w-xs text-sm text-white/40">
                We couldn&rsquo;t reach the server to load it. Check your
                connection and try again.
              </p>
              <button
                onClick={() => route.refetch()}
                disabled={route.isRefetching}
                className="mt-6 rounded-full bg-cyan-500 px-6 py-2.5 text-sm font-semibold text-black disabled:opacity-50"
              >
                {route.isRefetching ? "Trying…" : "Try again"}
              </button>
            </>
          ) : (
            <>
              <TicketX size={56} color="rgba(255,255,255,0.2)" />
              <p className="mt-4 text-xl font-bold text-white">
                Ticket Not Found
              </p>
              <p className="mt-1 max-w-xs text-sm text-white/40">
                This ticket may have been removed or is no longer available.
              </p>
              <button
                onClick={() => router.back()}
                className="mt-6 rounded-full bg-cyan-500 px-6 py-2.5 text-sm font-semibold text-black"
              >
                Go Back
              </button>
            </>
          )}
        </div>
      </div>
    );
  }

  const tier = ticket.tier || "ga";
  const accent = TIER_ACCENT[tier];
  const config = TIER_CONFIG[tier];
  const TierIcon = config.Icon;
  const isExpired = ticket.status === "expired";
  const isRefunded = ticket.status === "refunded";
  // Only a live pass is worth naming; a refunded or void one is not going
  // through a door, and the column it writes is the one the door reads.
  const isAdmissibleTicket =
    ticket.status === "valid" ||
    ticket.status === "checked_in" ||
    ticket.status === "transfer_pending";
  const attendeeName = dbTicket?.attendee_name ?? null;
  // What they actually paid, so the banner names a number they can match
  // against their statement rather than asking them to trust a word.
  const refundedAmount =
    typeof dbTicket?.purchase_amount_cents === "number" &&
    dbTicket.purchase_amount_cents > 0
      ? formatCents(dbTicket.purchase_amount_cents)
      : null;
  const isRevoked = ticket.status === "revoked";
  const isTransferPending = ticket.status === "transfer_pending";
  const isCheckedIn = ticket.status === "checked_in";
  const isActive = ticket.status === "valid";
  const isBlocked = isRevoked || isRefunded || isExpired || isCheckedIn;
  const heroImage = resolveImageUrl(ticket.eventImage);

  // Access details (only render rows that exist)
  const accessRows: { Icon: typeof Clock; label: string; value: string }[] = [];
  if (ticket.entryWindow)
    accessRows.push({
      Icon: Clock,
      label: "Entry Window",
      value: ticket.entryWindow,
    });
  if (ticket.tableNumber)
    accessRows.push({
      Icon: Hash,
      label: "Table",
      value: `Table ${ticket.tableNumber}`,
    });
  if (ticket.dressCode)
    accessRows.push({
      Icon: Shirt,
      label: "Dress Code",
      value: ticket.dressCode,
    });
  if (ticket.doorPolicy)
    accessRows.push({
      Icon: ShieldCheck,
      label: "Door Policy",
      value: ticket.doorPolicy,
    });
  const hasAccessDetails =
    accessRows.length > 0 || (ticket.perks && ticket.perks.length > 0);

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {/* Sticky header */}
      <header
        className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button
          onClick={() => router.back()}
          aria-label="Back"
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
        >
          <ArrowLeft size={18} color={semantic.text} />
        </button>
        <h1 className="flex-1 truncate text-[17px] font-semibold">
          {ticket.eventTitle || "Ticket"}
        </h1>
      </header>

      <main className="mx-auto w-full max-w-xl px-4 pb-40 pt-4">
        {/* ── 1. HERO CARD ── */}
        <section
          className={`relative overflow-hidden rounded-3xl ${
            isBlocked ? "opacity-60" : ""
          }`}
          style={{ minHeight: 260 }}
        >
          {heroImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heroImage}
              alt={ticket.eventTitle || "Event"}
              className="absolute inset-0 h-full w-full object-cover"
              style={{ filter: "blur(8px)", transform: "scale(1.1)" }}
            />
          ) : null}
          <div className="absolute inset-0 bg-black/40" />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(to bottom, rgba(0,0,0,0.3), rgba(0,0,0,0.7), rgba(0,0,0,0.92))",
            }}
          />
          <div className="relative flex min-h-[260px] flex-col justify-end gap-2 p-6">
            <span
              className="flex items-center gap-1.5 self-start rounded-full px-3 py-1.5"
              style={{ backgroundColor: config.badgeBg }}
            >
              <TierIcon size={12} color={accent} />
              <span
                className="text-[11px] font-extrabold tracking-[1.5px]"
                style={{ color: accent }}
              >
                {ticket.tierName || config.label}
              </span>
            </span>
            <h2 className="text-[28px] font-extrabold leading-8 tracking-tight text-white">
              {ticket.eventTitle || ticket.eventId}
            </h2>
            <div className="mt-1 flex flex-col gap-0.5">
              {ticket.eventDate ? (
                <p className="text-sm font-semibold text-white/70">
                  {formatEventDay(ticket.eventDate, ticketZone, {
                    weekday: "long",
                    month: "long",
                    day: "numeric",
                  })}
                </p>
              ) : null}
              {ticket.eventDate ? (
                <p className="text-sm font-semibold text-white/70">
                  {formatEventClock(ticket.eventDate, ticketZone)}
                </p>
              ) : null}
              {ticket.eventLocation ? (
                <p className="mt-0.5 flex items-center gap-1 text-[13px] font-medium text-white/50">
                  <MapPin size={12} color="rgba(255,255,255,0.5)" />
                  {ticket.eventLocation}
                </p>
              ) : null}
            </div>
            {ticket.promoter ? (
              <p className="mt-0.5 text-xs font-semibold italic text-white/45">
                Guest of @{ticket.promoter}
              </p>
            ) : null}
          </div>
        </section>

        {/* The way back to the event. The only link here used to be the pink
            add-ons card, which is an upsell wearing the event's clothes: a
            holder looking for the time, the address or the host had nothing to
            tap. Plain label, plain destination. */}
        {eventId ? (
          <button
            onClick={() => router.push(`/feed/events/${eventId}`)}
            aria-label="View event"
            className="mt-3 flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/4 px-4 py-3.5 text-left active:bg-white/6"
          >
            <span className="flex items-center gap-3">
              <CalendarDays size={18} color="rgba(255,255,255,0.7)" />
              <span className="text-sm font-bold text-white">View event</span>
            </span>
            <ChevronRight size={18} color={palette.textFaint} />
          </button>
        ) : null}

        {/* ── Transfer pending banner ── */}
        {isTransferPending ? (
          <div
            className="mt-4 flex items-center gap-2 rounded-2xl border px-4 py-3"
            style={{
              backgroundColor: tokenAlpha(palette.violet, 0.12),
              borderColor: tokenAlpha(palette.violet, 0.2),
            }}
          >
            <Shield size={16} color={palette.violet} />
            <span className="flex-1 text-[13px] font-semibold text-accent">
              {transferStatusError ? "Could not refresh transfer status" : "Transfer pending — waiting for recipient to accept"}
            </span>
            {transferStatusError ? (
              <button onClick={() => retryTransferStatus()} className="text-xs font-semibold text-accent">Retry transfer status</button>
            ) : outgoingTransfer ? (
              <button
                onClick={handleCancelTransfer}
                disabled={cancelingTransfer}
                className="rounded-lg px-3 py-1.5 text-xs font-bold text-accent disabled:opacity-50"
                style={{ backgroundColor: tokenAlpha(palette.violet, 0.25) }}
              >
                {cancelingTransfer ? "..." : "Cancel"}
              </button>
            ) : null}
          </div>
        ) : null}

        {/* ── Refunded / expired / revoked banner ──
            Refunded is amber, not red. Red is the app's alarm colour and it
            reads as "you did something wrong"; a refund is the opposite — the
            money came back. Amber is the same value the door uses for the same
            status, so staff and guest see one answer. It is also the only one
            of the three that owes an explanation, so it gets a second line
            instead of a lone verdict. */}
        {isRefunded ? (
          <div
            className="mt-4 rounded-2xl border px-4 py-3"
            style={{
              backgroundColor: "rgba(245,158,11,0.12)",
              borderColor: "rgba(245,158,11,0.25)",
            }}
          >
            <div className="flex items-center gap-2">
              <RotateCcw size={16} color="#F59E0B" aria-hidden />
              <span className="text-[13px] font-semibold" style={{ color: "#F59E0B" }}>
                {REFUND_TITLE}
              </span>
            </div>
            <p className="mt-1.5 text-[12px] leading-relaxed text-white/60">
              {REFUND_REASON}. {REFUND_TIMING}
            </p>
            {ticket.paid && refundedAmount ? (
              <p className="mt-1 text-[12px] font-semibold text-white/75">
                {refundedAmount} returned
              </p>
            ) : null}
          </div>
        ) : isExpired || isRevoked ? (
          <div
            className="mt-4 flex items-center gap-2 rounded-2xl border px-4 py-3"
            style={{
              backgroundColor: isRevoked
                ? "rgba(239,68,68,0.12)"
                : "rgba(163,163,163,0.1)",
              borderColor: isRevoked
                ? "rgba(239,68,68,0.2)"
                : "rgba(163,163,163,0.15)",
            }}
          >
            <Shield size={16} color={isRevoked ? semantic.danger : "#a3a3a3"} />
            <span
              className="text-[13px] font-semibold"
              style={{ color: isRevoked ? semantic.danger : "#a3a3a3" }}
            >
              {isRevoked
                ? "This ticket has been revoked"
                : "This event has ended"}
            </span>
          </div>
        ) : null}

        {/* ── Tear separator ── */}
        <div className="my-3 flex items-center gap-1 px-2">
          {Array.from({ length: 24 }).map((_, i) => (
            <span
              key={i}
              className="h-0.5 flex-1 rounded-full"
              style={{ backgroundColor: `${accent}30` }}
            />
          ))}
        </div>

        {/* ── 2. QR ZONE ── */}
        <section className="flex flex-col items-center gap-3 py-6">
          <span className="text-[11px] font-bold tracking-[2px] text-white/35">
            PRESENT AT DOOR
          </span>
          <div className="relative rounded-3xl bg-[#0a0a0a] p-6">
            {qrDataUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={qrDataUrl}
                alt="Ticket QR code"
                width={220}
                height={220}
                className="rounded-xl"
                style={{ display: "block" }}
              />
            ) : (
              <div className="h-[220px] w-[220px] animate-pulse rounded-xl bg-white/10" />
            )}
            {isBlocked ? (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-3xl bg-black/85">
                {isCheckedIn ? (
                  <>
                    <CheckCircle2 size={28} color={semantic.info} />
                    <span className="text-base font-bold text-info">
                      Checked In
                    </span>
                  </>
                ) : isRefunded ? (
                  <>
                    <RotateCcw size={28} color="#F59E0B" aria-hidden />
                    <span className="text-base font-bold text-[#F59E0B]">
                      Refunded
                    </span>
                  </>
                ) : isRevoked ? (
                  <>
                    <XCircle size={28} color={palette.signal} />
                    <span className="text-base font-bold text-signal">
                      Revoked
                    </span>
                  </>
                ) : (
                  <>
                    <Lock size={28} color="#a3a3a3" />
                    <span className="text-base font-bold text-[#a3a3a3]">
                      Expired
                    </span>
                  </>
                )}
              </div>
            ) : null}
          </div>
          {isCheckedIn && ticket.checkedInAt ? (
            <span className="flex items-center gap-1.5 text-[13px] font-semibold text-info">
              <CheckCircle2 size={14} color={semantic.info} />
              Checked in at {formatTime(ticket.checkedInAt)}
            </span>
          ) : isActive ? (
            <span className="text-[13px] font-medium text-white/45">
              Present this at the door
            </span>
          ) : null}
          <span className="font-mono text-[11px] font-bold tracking-[2px] text-white/25">
            {ticket.id.slice(0, 12).toUpperCase()}
          </span>
        </section>

        {/* ── Transferable label ── */}
        <div className="mb-5 flex justify-center">
          <span
            className="rounded-full border px-3.5 py-1 text-[11px] font-bold tracking-wide"
            style={{
              borderColor: (ticket.transferable ?? true)
                ? tokenAlpha(semantic.info, 0.2)
                : palette.surface2,
              color: (ticket.transferable ?? true)
                ? semantic.info
                : "rgba(255,255,255,0.25)",
            }}
          >
            {(ticket.transferable ?? true) ? "Transferable" : "Non-transferable"}
          </span>
        </div>

        {/* ── 2.5 UPGRADE CARD ── */}
        {isActive && upgradeTiers.length > 0
          ? (() => {
              const cheapest = upgradeTiers[0];
              const diffDollars = Math.max(
                0,
                ((cheapest.price_cents ?? 0) -
                  (dbTicket?.purchase_amount_cents ?? 0)) /
                  100,
              );
              const extraCount = upgradeTiers.length - 1;
              return (
                <div
                  className="mb-5 flex flex-col gap-2 rounded-3xl border p-4"
                  style={{
                    backgroundColor: tokenAlpha(palette.violet, 0.12),
                    borderColor: "rgba(192,132,252,0.30)",
                  }}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className="flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-extrabold tracking-[1.2px] text-accent"
                      style={{ backgroundColor: "rgba(192,132,252,0.18)" }}
                    >
                      <Sparkles size={12} color={semantic.accent} />
                      UPGRADE AVAILABLE
                    </span>
                    <span className="text-[22px] font-extrabold tracking-tight text-accent tabular-nums">
                      +${diffDollars.toFixed(diffDollars % 1 === 0 ? 0 : 2)}
                    </span>
                  </div>
                  <p className="text-lg font-bold text-white">{cheapest.name}</p>
                  <p className="text-xs leading-4 text-white/55">
                    Pay only the difference · Wallet updates automatically
                  </p>
                  <button
                    onClick={() =>
                      router.push(`/feed/ticket/upgrade/${eventId}`)
                    }
                    aria-label={`Upgrade to ${cheapest.name}`}
                    className="mt-1 flex h-12 items-center justify-center gap-1.5 rounded-2xl text-[15px] font-extrabold text-black active:opacity-85"
                    style={{ backgroundColor: semantic.accent }}
                  >
                    Upgrade to {cheapest.name}
                    <ChevronRight size={18} color="#000" strokeWidth={2.5} />
                  </button>
                  {extraCount > 0 ? (
                    <button
                      onClick={() =>
                        router.push(`/feed/ticket/upgrade/${eventId}`)
                      }
                      className="py-1 text-center text-xs font-semibold text-accent/85 active:opacity-70"
                    >
                      +{extraCount} more {extraCount === 1 ? "tier" : "tiers"}{" "}
                      available
                    </button>
                  ) : null}
                </div>
              );
            })()
          : null}

        {/* A service keeps the existing admission and uses the normal checkout. */}
        {serviceTiers.map((tier) => (
          <button
            key={tier.id}
            type="button"
            data-testid={`ticket-service-${tier.id}`}
            onClick={() => router.push(ticketServicePurchaseHref(eventId, tier.id, "web"))}
            className="mb-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-pink-400/30 bg-pink-400/10 px-4 py-3.5 text-left"
          >
            <span><span className="block text-sm font-bold">Buy {tier.name}</span>
              <span className="mt-0.5 block text-xs text-white/55">Separate service · Your admission stays unchanged</span></span>
            <ChevronRight size={18} color="rgb(255,109,193)" />
          </button>
        ))}

        {/* ── 2.7 ADD-ONS — link to event detail ── */}
        {canBuyMore && eventId ? (
          <button
            onClick={() => router.push(`/feed/events/${eventId}`)}
            aria-label="Add more for this event"
            className="mb-4 flex w-full items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left active:opacity-85"
            style={{
              backgroundColor: "rgba(255,109,193,0.10)",
              borderColor: "rgba(255,109,193,0.30)",
            }}
          >
            <span
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{ backgroundColor: "rgba(255,109,193,0.18)" }}
            >
              <Sparkles size={18} color="rgb(255,109,193)" />
            </span>
            <span className="flex-1">
              <span className="block text-sm font-bold text-white">
                Add more for this event
              </span>
              <span className="mt-0.5 block text-xs text-white/55">
                Coat check, drinks, extra tickets — pay in one go
              </span>
            </span>
            <ChevronRight size={18} color="rgb(255,109,193)" />
          </button>
        ) : null}

        {/* ── 2.8 YOUR ADD-ONS (WS-3, holder-side) ── */}
        {myAddons.length > 0 ? (
          <section className="mb-4 flex flex-col gap-2.5">
            <span className="ml-1 text-[11px] font-bold tracking-[2px] text-white/35">
              YOUR ADD-ONS
            </span>
            <div className="flex flex-col gap-2">
              {myAddons.map((addon) => (
                <OwnedAddonRow key={addon.id} addon={addon} />
              ))}
            </div>
          </section>
        ) : null}

        {/* ── Handed to you ──
            A transferred pass looked identical to one you bought, which is
            disorienting when you open it in a queue and cannot remember buying
            it. Names the sender when the handle resolves and stays truthful
            when it does not. */}
        {dbTicket?.transferred_from && isAdmissibleTicket ? (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-violet/25 bg-violet/10 px-4 py-3">
            <Send size={16} color="#B98CE8" aria-hidden />
            <span className="text-[13px] font-semibold text-[#B98CE8]">
              {transferSender.data
                ? `Transferred to you by @${transferSender.data}`
                : "Transferred to you"}
            </span>
          </div>
        ) : null}

        {/* ── 3. ATTENDEE ──
            Whose pass this is. The door resolves its list from this column
            first (attendee_name → account → guest_name), so a name set here is
            the name staff read out. Editable by the holder and by whoever
            bought the order, which is what makes a multi-ticket purchase
            usable: four passes bought together were four identical rows. */}
        {isAdmissibleTicket ? (
          <section className="mb-4 flex flex-col gap-2.5">
            <span className="ml-1 text-[11px] font-bold tracking-[2px] text-white/35">
              ATTENDEE
            </span>
            <div className="rounded-3xl border border-white/6 bg-white/4 p-4">
              {editingName ? (
                <div className="flex flex-col gap-3">
                  <label
                    htmlFor="attendee-name"
                    className="text-[11px] font-semibold uppercase tracking-wide text-white/40"
                  >
                    Name on this ticket
                  </label>
                  <input
                    id="attendee-name"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={80}
                    autoFocus
                    placeholder="Who is using this ticket?"
                    className="h-11 rounded-xl border border-white/15 bg-black/40 px-3 text-[15px] text-white placeholder:text-white/30 focus:border-white/40 focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAttendeeName.mutate(
                          { ticketId: ticket.id, name: nameDraft },
                          {
                            onSuccess: (r: { ok: boolean }) => {
                              if (r.ok) setEditingName(false);
                            },
                          },
                        );
                      }}
                      disabled={setAttendeeName.isPending}
                      className="h-11 flex-1 rounded-xl bg-white text-[14px] font-bold text-black disabled:opacity-50"
                    >
                      {setAttendeeName.isPending ? "Saving…" : "Save name"}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingName(false);
                        setNameDraft(dbTicket?.attendee_name ?? "");
                      }}
                      className="h-11 rounded-xl border border-white/15 px-4 text-[14px] font-semibold text-white"
                    >
                      Cancel
                    </button>
                  </div>
                  {setAttendeeName.data && !setAttendeeName.data.ok ? (
                    <p role="alert" className="text-[12px] text-signal">
                      {setAttendeeName.data.error === "not_allowed"
                        ? "Only the ticket holder or the person who bought it can change this name."
                        : setAttendeeName.data.error === "name_too_long"
                          ? "That name is too long — 80 characters maximum."
                          : "Could not save the name. Try again."}
                    </p>
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/6">
                    <UserIcon size={16} color={accent} />
                  </span>
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
                      Name on this ticket
                    </span>
                    <span
                      className={`text-sm font-semibold ${
                        attendeeName ? "text-white" : "text-white/40"
                      }`}
                    >
                      {attendeeName || "Not set"}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setNameDraft(dbTicket?.attendee_name ?? "");
                      setEditingName(true);
                    }}
                    className="h-9 shrink-0 rounded-xl border border-white/15 px-3 text-[13px] font-semibold text-white active:bg-white/10"
                  >
                    {attendeeName ? "Edit" : "Add name"}
                  </button>
                </div>
              )}
            </div>
          </section>
        ) : null}

        {/* ── 4. ACCESS DETAILS ── */}
        {hasAccessDetails ? (
          <section className="mb-4 flex flex-col gap-2.5">
            <span className="ml-1 text-[11px] font-bold tracking-[2px] text-white/35">
              ACCESS DETAILS
            </span>
            <div className="flex flex-col gap-3.5 rounded-3xl border border-white/6 bg-white/4 p-4">
              {accessRows.map((row, i) => {
                const RowIcon = row.Icon;
                return (
                  <div key={i} className="flex gap-3">
                    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/6">
                      <RowIcon size={16} color={accent} />
                    </span>
                    <span className="flex flex-1 flex-col gap-0.5">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
                        {row.label}
                      </span>
                      <span className="text-sm font-semibold text-white">
                        {row.value}
                      </span>
                    </span>
                  </div>
                );
              })}
              {ticket.perks && ticket.perks.length > 0 ? (
                <div className="flex gap-3">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/6">
                    <Sparkles size={16} color={accent} />
                  </span>
                  <span className="flex flex-1 flex-col gap-0.5">
                    <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
                      Included
                    </span>
                    <span className="mt-1 flex flex-wrap gap-1.5">
                      {ticket.perks.map((perk, i) => (
                        <span
                          key={i}
                          className="rounded-xl border px-2.5 py-1 text-xs font-semibold"
                          style={{
                            borderColor: `${accent}30`,
                            color: accent,
                          }}
                        >
                          {perk}
                        </span>
                      ))}
                    </span>
                  </span>
                </div>
              ) : null}
            </div>
          </section>
        ) : null}

        {/* ── Danger zone: server-authorized cancellation or refund ── */}
        {isActive && dbTicket && selfServiceAction ? (
          <div className="mt-2 flex flex-col items-center">
            {refundStep === "idle" ? (
              <button
                onClick={() => setRefundStep("confirm")}
                className="flex items-center gap-1.5 rounded-xl border px-4 py-2.5 text-[13px] font-semibold text-danger active:opacity-75"
                style={{ borderColor: "rgba(239,68,68,0.22)" }}
              >
                <TicketX size={15} color={semantic.danger} />
                {actionCopy.label}
              </button>
            ) : refundStep === "confirm" ? (
              <div
                className="flex w-full flex-col gap-2.5 rounded-2xl border p-4"
                style={{
                  backgroundColor: "rgba(239,68,68,0.06)",
                  borderColor: "rgba(239,68,68,0.18)",
                }}
              >
                <p className="text-[15px] font-bold text-white">
                  {actionCopy.title}
                </p>
                <p className="text-[13px] leading-[18px] text-white/50">
                  {actionCopy.body}
                </p>
                <div className="mt-1 flex gap-2.5">
                  <button
                    onClick={() => setRefundStep("idle")}
                    className="flex-1 rounded-xl bg-white/6 py-2.5 text-sm font-semibold text-white/70"
                  >
                    Keep Ticket
                  </button>
                  <button
                    onClick={handleRefund}
                    className="flex-1 rounded-xl py-2.5 text-sm font-bold text-danger"
                    style={{ backgroundColor: "rgba(239,68,68,0.18)" }}
                  >
                    Yes, Cancel
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 py-3">
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-danger border-t-transparent" />
                <span className="text-[13px] text-white/50">
                  {actionCopy.loading}
                </span>
              </div>
            )}
          </div>
        ) : null}
      </main>

      {/* ── Sticky bottom actions (only for active tickets) ── */}
      {isActive ? (
        <div
          className="fixed inset-x-0 bottom-0 z-20 border-t border-white/8 bg-ink/96 backdrop-blur"
          style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 12px + var(--dvnt-tabbar-clearance))" }}
        >
          <div className="mx-auto flex w-full max-w-xl gap-2.5 px-4 pt-3">
            {/* Calendar */}
            <button
              onClick={handleCalendar}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl bg-white/6 py-3.5 text-[13px] font-bold text-white active:opacity-85"
            >
              <CalendarPlus size={16} color={semantic.text} />
              Calendar
            </button>
            {/* Share */}
            <button
              onClick={handleShare}
              disabled={shareState === "loading"}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-2xl py-3.5 text-[13px] font-bold active:opacity-85 disabled:opacity-60"
              style={{ backgroundColor: `${accent}20`, color: accent }}
            >
              <Share2 size={16} color={accent} />
              Share
            </button>
            {/* Transfer */}
            <button
              onClick={() => {
                setTransferQuery("");
                setShowTransferModal(true);
              }}
              disabled={transferState === "loading"}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-2xl py-3.5 text-[13px] font-bold text-white active:opacity-85 disabled:opacity-60 ${
                transferState === "success" ? "bg-cyan-500/10" : "bg-white/6"
              }`}
            >
              {transferState === "success" ? (
                <CheckCircle2 size={16} color={semantic.info} />
              ) : (
                <Send size={16} color={semantic.text} />
              )}
              {transferState === "loading"
                ? "..."
                : transferState === "success"
                  ? "Sent"
                  : "Transfer"}
            </button>
          </div>
        </div>
      ) : null}

      {/* ── Transfer dialog — kit Dialog ── */}
      <Dialog
        open={showTransferModal}
        onClose={() => setShowTransferModal(false)}
        title="Transfer Ticket"
      >
        <p className="mb-4 text-[13px] leading-[18px] text-white/50">
          Search by username or name. Tap a result to send the ticket.
        </p>
        <input
          value={transferQuery}
          onChange={(e) => setTransferQuery(e.target.value)}
          placeholder="Search users"
          autoFocus
          autoCapitalize="none"
          autoCorrect="off"
          className="mb-4 w-full rounded-xl border border-white/10 bg-white/6 px-4 py-3 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-cyan-500/60"
        />
        <div className="flex max-h-80 flex-col gap-1.5 overflow-y-auto">
          {transferQuery.length === 0 ? (
            <p className="py-5 text-center text-[13px] text-white/45">
              Type to find a friend
            </p>
          ) : isSearchingUsers && transferResults.length === 0 ? (
            <p className="py-5 text-center text-[13px] text-white/45">
              Searching…
            </p>
          ) : transferResults.length === 0 ? (
            <p className="py-5 text-center text-[13px] text-white/45">
              No users matching “{transferQuery}”
            </p>
          ) : (
            transferResults.slice(0, 6).map((u: any) => {
              const avatarUrl = resolveImageUrl(u.avatar);
              return (
                <button
                  key={u.id}
                  onClick={() => handleTransferToUser(u.username)}
                  className="flex items-center gap-3 rounded-xl px-2.5 py-2 text-left active:bg-white/6"
                >
                  {avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={avatarUrl}
                      alt={u.username}
                      className="h-10 w-10 shrink-0 rounded-xl object-cover bg-white/10"
                    />
                  ) : (
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-sm font-bold text-white/60">
                      {(u.username || "?").slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-[15px] font-semibold text-white">
                      {u.name}
                    </span>
                    <span className="truncate text-sm font-bold text-white/70">
                      @{u.username}
                    </span>
                  </span>
                </button>
              );
            })
          )}
        </div>
      </Dialog>
    </div>
  );
}

// ── Owned add-on row (WS-3) — status machine + door QR for redeemables ──

const ADDON_STATUS_CHIP: Record<
  OrderAddonRecord["status"],
  { bg: string; text: string; label: string }
> = {
  unfulfilled: {
    bg: tokenAlpha(semantic.info, 0.14),
    text: semantic.info,
    label: "Ready",
  },
  fulfilled: {
    bg: "rgba(34,197,94,0.14)",
    text: semantic.success,
    label: "Fulfilled",
  },
  redeemed: {
    bg: tokenAlpha(palette.violet, 0.16),
    text: semantic.accent,
    label: "Redeemed",
  },
  refunded: {
    bg: "rgba(239,68,68,0.14)",
    text: semantic.danger,
    label: "Refunded",
  },
};

function OwnedAddonRow({ addon }: { addon: OrderAddonRecord }) {
  const chip = ADDON_STATUS_CHIP[addon.status] ?? ADDON_STATUS_CHIP.unfulfilled;
  const name = addon.ticket_addons?.name || "Add-on";
  const variantName = addon.ticket_addon_variants?.name || null;
  const showQr =
    !!addon.qr_token &&
    !!addon.ticket_addons?.is_redeemable &&
    addon.status === "unfulfilled";

  // QR data url for the redeemable add-on's own token (server-issued at
  // cart_complete_issuance). Query-cached — no useState.
  const { data: addonQrUrl } = useQuery<string | null>({
    queryKey: ["addon-qr", addon.qr_token ?? ""],
    enabled: showQr,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        return await (
          QRCode as unknown as {
            toDataURL: (
              text: string,
              opts?: { width?: number; margin?: number },
            ) => Promise<string>;
          }
        ).toDataURL(addon.qr_token as string, { width: 200, margin: 1 });
      } catch {
        return null;
      }
    },
  });

  return (
    <div className="flex flex-col rounded-2xl border border-white/6 bg-white/4 p-3.5">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/6">
          <Sparkles size={15} color="rgb(255,109,193)" />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-sm font-bold text-white">
            {name}
            {variantName ? (
              <span className="font-semibold text-white/55">
                {" "}
                · {variantName}
              </span>
            ) : null}
          </span>
          <span className="text-xs text-white/45">
            {addon.status === "redeemed" && addon.redeemed_at
              ? `Redeemed ${formatTime(addon.redeemed_at)}`
              : addon.ticket_addons?.is_redeemable
                ? "Show its code at the door"
                : "Pick up / fulfillment at the event"}
          </span>
        </span>
        {addon.quantity > 1 ? (
          <span className="shrink-0 font-mono text-sm font-bold text-white/70">
            ×{addon.quantity}
          </span>
        ) : null}
        <span
          className="shrink-0 rounded-lg px-2 py-1 text-[10px] font-extrabold tracking-wide"
          style={{ backgroundColor: chip.bg, color: chip.text }}
        >
          {chip.label}
        </span>
      </div>
      {showQr ? (
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-[#0a0a0a] p-3">
          {addonQrUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={addonQrUrl}
              alt={`${name} QR code`}
              width={92}
              height={92}
              className="rounded-lg"
              style={{ display: "block" }}
            />
          ) : (
            <div className="h-[92px] w-[92px] animate-pulse rounded-lg bg-white/10" />
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="text-[11px] font-bold tracking-[1.5px] text-white/35">
              SCAN AT DOOR
            </span>
            <span className="truncate font-mono text-[10px] tracking-wide text-white/40">
              {(addon.qr_token ?? "").slice(0, 16).toUpperCase()}
            </span>
          </span>
        </div>
      ) : null}
    </div>
  );
}

export default TicketDetailScreen;
