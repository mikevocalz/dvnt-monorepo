"use client";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { ticketCategoryLabel } from "@dvnt/app/lib/tickets/ticket-category";

/**
 * My Tickets — web (port of native `app/(protected)/events/my-tickets.tsx`).
 *
 * Law 1 (data wiring is sacred): the list comes from the EXACT native hooks —
 * `useMyTickets()`, `usePendingTransfers()`, `useTicketViewerId()` — with
 * accept/decline via `ticketsApi.acceptTransfer/declineTransfer` and both
 * viewer-keyed caches invalidated afterwards, exactly like native.
 * Law 3: raw semantic HTML + Tailwind only (NativeWind interop off). No View/Text.
 * Lists = TanStack Virtual (never FlatList/FlashList). Avatars/thumbs are rounded
 * squares, never pills. Active upcoming/past tab lives in a tiny Zustand store.
 *
 * Native renders a QR via react-native-qrcode-svg (native-only). On web there is
 * no QR lib present, so the ticket card surfaces the ticket code; the full QR
 * lives on the ticket detail route. Either way the credential only renders when
 * `resolveTicketAccess()` says the viewer holds the pass and the pass is not
 * mid-transfer — it fails closed on an unknown viewer, an unowned row, or a
 * status this build does not recognise.
 *
 * `useMotionTier()` resolves to "lite" under `prefers-reduced-motion: reduce`
 * (see its `.web.ts` twin) and the skeleton stops pulsing, mirroring native's
 * entrance-animation downgrade.
 *
 * ponytail: incoming transfers only. A transfer the member *started* can be
 * cancelled on native but not here — `getPendingTransfers()` returns `outgoing`
 * and this screen drops it, so the web ceiling is "your pass shows Transfer
 * Pending with no code"; cancelling still needs the app.
 */

import { useCallback, useMemo, useRef } from "react";
import { useStore } from "zustand";
import type { StoreApi } from "zustand/vanilla";
import {
  createPendingTransferCardStore,
  type PendingTransferCardState,
} from "./stores/pending-transfer-card-store";
import { useScrollRestoration } from "@dvnt/app/lib/hooks/use-scroll-restoration.web";
import { CardLink } from "@dvnt/app/components/ui/card-link.web";
import { useRouter } from "solito/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowLeft,
  Calendar,
  MapPin,
  QrCode,
  Send,
  Shirt,
  Sparkles,
  Ticket,
} from "lucide-react";
import {
  ticketKeys,
  useMyTickets,
  usePendingTransfers,
  useTicketViewerAuthId,
  useTicketViewerId,
} from "@dvnt/app/lib/hooks/use-tickets";
import { toast } from "@dvnt/app/lib/toast";
import { qk } from "@dvnt/app/lib/query/keys";
import { isAdmissible } from "@dvnt/app/lib/tickets/ticket-access";
import { useMotionTier } from "@dvnt/app/lib/navigation/use-motion-tier";
import {
  pendingTransferTicketIds,
  resolveTicketAccess,
} from "@dvnt/app/lib/tickets/ticket-access";
import { ticketsApi, type TicketRecord } from "@dvnt/app/lib/api/tickets";
import { addonsApi, type OrderAddonRecord } from "@dvnt/app/lib/api/addons";
import {
  useMyTicketsTabStore,
  type TicketsTab,
} from "./my-tickets-tab-store";

const CDN_URL =
  process.env.NEXT_PUBLIC_BUNNY_CDN_URL ||
  process.env.EXPO_PUBLIC_BUNNY_CDN_URL ||
  "https://dvnt.b-cdn.net";

function resolveImageUrl(src: string | null | undefined): string | null {
  if (!src) return null;
  if (src.startsWith("http")) return src;
  return `${CDN_URL}/${src}`;
}

const STATUS_COLORS: Record<
  string,
  { bg: string; text: string; label: string }
> = {
  active: { bg: "rgba(34, 197, 94, 0.15)", text: semantic.success, label: "Active" },
  scanned: { bg: "rgba(59, 130, 246, 0.15)", text: "#3B82F6", label: "Used" },
  // Amber, not red. Red is this app's alarm colour and a refund is not an
  // alarm — the money came back. It also matches the door's "Not valid" chip
  // and the pass screen's banner, so one status wears one colour wherever it
  // appears.
  refunded: { bg: "rgba(245, 158, 11, 0.15)", text: "#F59E0B", label: "Refunded" },
  void: { bg: "rgba(107, 114, 128, 0.15)", text: "#6B7280", label: "Void" },
  transfer_pending: {
    bg: tokenAlpha(palette.violet, 0.15),
    text: palette.violet,
    label: "Transfer Pending",
  },
  payment_pending: {
    bg: "rgba(234, 179, 8, 0.15)",
    text: "#EAB308",
    label: "Payment Pending",
  },
};

const ROW_HEIGHT = 122; // 110px card + 12px gap

type Row =
  | { kind: "transfer"; key: string; transfer: any }
  | { kind: "ticket"; key: string; ticket: TicketRecord };

function formatEventDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function isUpcoming(ticket: TicketRecord): boolean {
  if (!ticket.event_date) return true; // undated tickets default to upcoming
  const d = new Date(ticket.event_date).getTime();
  if (Number.isNaN(d)) return true;
  // Same-day or future events count as upcoming.
  return d >= Date.now() - 24 * 60 * 60 * 1000;
}

function TicketCard({
  ticket,
  addonCount = 0,
  viewerId,
  viewerAuthId,
  transferringTicketIds,
}: {
  ticket: TicketRecord;
  /** Owned add-ons for this event (order_addons) — WS-3 wallet badge. */
  addonCount?: number;
  /** `useTicketViewerId()` — "anon" when signed out. */
  viewerId: string;
  /** `useTicketViewerAuthId()` — the id the pass is stamped with. */
  viewerAuthId?: string;
  transferringTicketIds: ReadonlySet<string>;
}) {
  const access = resolveTicketAccess({
    ticket,
    viewerId,
    viewerAuthId,
    transferringTicketIds,
  });
  const status =
    access.denial === "mid-transfer"
      ? STATUS_COLORS.transfer_pending
      : STATUS_COLORS[ticket.status] || STATUS_COLORS.void;
  const isCoatCheck = ticket.category === "coat_check";
  const imageUrl = resolveImageUrl(ticket.event_image);

  return (
    <CardLink
      href={`/feed/ticket/${ticket.id}`}
      ariaLabel={`${
        isCoatCheck ? "Coat check" : ticket.ticket_type_name || ticketCategoryLabel(ticket.category)
      } for ${ticket.event_title || "event"}. ${status.label}.`}
      // A spent pass is dimmed so the eye skips it when scanning a list for
      // tonight's ticket. Not hidden and still tappable — the detail screen is
      // where "refunded" is explained, and a card you cannot open is a dead
      // end. 70% keeps the chip legible against AA.
      className={`flex overflow-hidden rounded-2xl border cursor-pointer transition-colors ${
        isAdmissible(ticket.status) ? "" : "opacity-70"
      } ${
        isCoatCheck
          ? "border-purple-500/20 bg-slate-950 active:bg-slate-900"
          : "border-white/10 bg-white/4 active:bg-white/6"
      }`}
      style={{ height: 110 }}
    >
      {/* Event thumb (rounded square crop, never a pill) */}
      {imageUrl && !isCoatCheck ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl}
          alt={ticket.event_title || "Event"}
          className="h-full w-20 shrink-0 object-cover bg-white/10"
        />
      ) : (
        <div className="flex h-full w-20 shrink-0 items-center justify-center bg-white/8">
          {isCoatCheck ? (
            <Shirt size={22} color="#A78BFA" />
          ) : (
            <Ticket size={24} color="#666" />
          )}
        </div>
      )}

      {/* Info */}
      <div className="flex min-w-0 flex-1 flex-col justify-between p-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-white">
            {ticket.event_title || "Event"}
          </p>
          <p className="mt-0.5 truncate text-xs text-white/60">
            {isCoatCheck
              ? `Coat Check · ${ticket.ticket_type_name || "Pass"}`
              : ticket.ticket_type_name}
          </p>
          {addonCount > 0 ? (
            <span className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-magenta">
              <Sparkles size={9} color={palette.magenta} />
              +{addonCount} add-on{addonCount === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>

        <div className="mt-2 flex items-center gap-3">
          {ticket.event_date ? (
            <span className="flex items-center gap-1 text-[10px] text-white/60">
              <Calendar size={10} color="#999" />
              {formatEventDate(ticket.event_date)}
            </span>
          ) : null}
          {ticket.event_location ? (
            <span className="flex min-w-0 items-center gap-1 text-[10px] text-white/60">
              <MapPin size={10} color="#999" />
              <span className="truncate">{ticket.event_location}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Status + QR/code */}
      <div className="flex w-24 shrink-0 flex-col items-center justify-center gap-2 px-3">
        <span
          style={{ backgroundColor: status.bg, color: status.text }}
          className="rounded-full px-2 py-0.5 text-[10px] font-semibold"
        >
          {status.label}
        </span>
        {/* Credential gate. `canShowCredential` is false for a signed-out read,
            a row that is not this viewer's, a pass mid-transfer, and any status
            this build does not recognise — see lib/tickets/ticket-access.ts. */}
        {access.canShowCredential ? (
          isCoatCheck ? (
            <Shirt size={18} color="#A78BFA" />
          ) : (
            <div className="flex flex-col items-center gap-0.5">
              <QrCode size={20} color={palette.violet} />
              {ticket.qr_token ? (
                <span className="font-mono text-[9px] tracking-wide text-white/40">
                  {ticket.qr_token.slice(0, 8).toUpperCase()}
                </span>
              ) : null}
            </div>
          )
        ) : access.denial === "mid-transfer" ? (
          // The badge above already says "Transfer Pending". This line only has
          // to answer the question the missing QR raises.
          <span className="text-center text-[9px] leading-tight text-white/40">
            Code hidden
          </span>
        ) : null}
      </div>
    </CardLink>
  );
}

function PendingTransferCard({
  transfer,
  onAction,
}: {
  transfer: any;
  onAction: () => void;
}) {
  const storeRef = useRef<StoreApi<PendingTransferCardState> | null>(null);
  if (storeRef.current === null) storeRef.current = createPendingTransferCardStore();
  const isActing = useStore(storeRef.current, (st) => st.isActing);
  const setIsActing = useStore(storeRef.current, (st) => st.setIsActing);
  const router = useRouter();
  const eventTitle = transfer.tickets?.events?.title || "Event";
  const tierName = transfer.tickets?.ticket_types?.name || "Ticket";

  // Accepting told you nothing and took you nowhere: the card vanished on
  // refetch and the pass you had just been given was somewhere in a list. Now
  // it confirms, then opens the actual ticket — the thing you accepted it for.
  const handleAccept = async () => {
    setIsActing(true);
    const result = await ticketsApi.acceptTransfer(transfer.id);
    setIsActing(false);
    if (result.error || !result.ticket_id) {
      toast.error("Could not accept the transfer", {
        description: result.error ?? "Try again in a moment.",
      });
      return;
    }
    toast.success(`${eventTitle} is yours`, {
      description: "Opening your ticket.",
    });
    onAction();
    router.push(`/feed/ticket/${result.ticket_id}`);
  };

  // `window.confirm` is a browser chrome dialog in the middle of an app that
  // has its own language for this, and it blocks the page while it is up.
  // Declining is also reversible by asking the sender again, so a second step
  // buys nothing — the toast carries the undo affordance instead.
  const handleDecline = async () => {
    setIsActing(true);
    const result = await ticketsApi.declineTransfer(transfer.id);
    setIsActing(false);
    if (result.error) {
      toast.error("Could not decline the transfer", { description: result.error });
      return;
    }
    toast(`Declined ${eventTitle}`, {
      description: "The sender keeps their ticket.",
    });
    onAction();
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-white/10 bg-white/4 p-3">
      <div className="mb-2 flex items-center gap-2">
        <Send size={14} color={palette.violet} />
        <span className="text-xs font-semibold text-purple-400">
          Incoming Transfer
        </span>
      </div>
      <p className="truncate text-sm font-bold text-white">{eventTitle}</p>
      <p className="mt-0.5 text-xs text-white/60">{tierName}</p>
      {transfer.expires_at ? (
        <p className="mt-1 text-[10px] text-white/50">
          Expires{" "}
          {new Date(transfer.expires_at).toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "numeric",
            minute: "2-digit",
          })}
        </p>
      ) : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          onClick={handleAccept}
          disabled={isActing}
          className="flex-1 rounded-lg bg-cyan-500 py-2 text-xs font-semibold text-black disabled:opacity-50"
        >
          {isActing ? "..." : "Accept"}
        </button>
        <button
          type="button"
          onClick={handleDecline}
          disabled={isActing}
          className="flex-1 rounded-lg border border-white/10 py-2 text-xs font-semibold text-white/70 disabled:opacity-50"
        >
          Decline
        </button>
      </div>
    </div>
  );
}

const TABS: { key: TicketsTab; label: string }[] = [
  { key: "upcoming", label: "Upcoming" },
  { key: "past", label: "Past" },
];

export function MyTicketsScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const viewerId = useTicketViewerId();
  const viewerAuthId = useTicketViewerAuthId();
  const motionTier = useMotionTier();
  const { data: tickets, isLoading, isError, refetch } = useMyTickets();

  const activeTab = useMyTicketsTabStore((s) => s.activeTab);
  const setActiveTab = useMyTicketsTabStore((s) => s.setActiveTab);

  // Owned add-ons (WS-3) → per-event count badge on the ticket card.
  const { data: myAddons = [] } = useQuery<OrderAddonRecord[]>({
    queryKey: ["my-order-addons", viewerId, "all"],
    staleTime: 60 * 1000,
    queryFn: () => addonsApi.getMyAddons(),
  });
  const addonCountByEvent = useMemo(() => {
    const map = new Map<string, number>();
    for (const addon of myAddons) {
      if (addon.status === "refunded") continue;
      const key = String(addon.event_id);
      map.set(key, (map.get(key) ?? 0) + addon.quantity);
    }
    return map;
  }, [myAddons]);

  // Native hook, not a local fetch: it is auth-gated, viewer-keyed and
  // invalidatable, so a logout cannot leave the previous member's incoming
  // transfers on screen.
  const transfers = usePendingTransfers();
  const pendingTransfers = transfers.data ?? [];

  /** Ids frozen by a transfer in flight — see `lib/tickets/ticket-access.ts`. */
  const transferringTicketIds = useMemo(
    () => pendingTransferTicketIds(pendingTransfers),
    [pendingTransfers],
  );

  const handleTransferAction = useCallback(() => {
    queryClient.invalidateQueries({ queryKey: qk.tickets.transfers(viewerId) });
    queryClient.invalidateQueries({ queryKey: qk.tickets.mine(viewerId) });
    refetch();
  }, [queryClient, refetch, viewerId]);


  const { upcoming, past } = useMemo(() => {
    const all = tickets || [];
    return {
      upcoming: all.filter(isUpcoming),
      past: all.filter((t) => !isUpcoming(t)),
    };
  }, [tickets]);

  const rows = useMemo<Row[]>(() => {
    const list: Row[] = [];
    if (activeTab === "upcoming") {
      for (const t of pendingTransfers) {
        list.push({ kind: "transfer", key: `transfer-${t.id}`, transfer: t });
      }
      for (const t of upcoming) {
        list.push({ kind: "ticket", key: t.id, ticket: t });
      }
    } else {
      for (const t of past) {
        list.push({ kind: "ticket", key: t.id, ticket: t });
      }
    }
    return list;
  }, [activeTab, pendingTransfers, upcoming, past]);

  const parentRef = useRef<HTMLDivElement>(null);
  // The wallet owns its scroll, so Back from a ticket used to land on the
  // first pass no matter how far down the one you opened was.
  useScrollRestoration(parentRef, "my-tickets");
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  const showEmpty =
    !isLoading && !isError && rows.length === 0;

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {/* Sticky header */}
      <div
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
        <h1 className="flex-1 text-[17px] font-semibold">My Tickets</h1>
      </div>

      <main className="mx-auto w-full max-w-2xl px-4 py-4">
        {/* Tabs */}
        <div className="mb-4 flex gap-2 rounded-xl border border-white/8 bg-white/4 p-1">
          {TABS.map((tab) => {
            const active = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => setActiveTab(tab.key)}
                className={`flex-1 rounded-lg py-2 text-sm font-semibold transition-colors ${
                  active
                    ? "bg-cyan-500 text-black"
                    : "text-white/60 active:bg-white/6"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {transfers.isError ? (
          <div role="status" className="mb-3 flex items-center gap-3 rounded-xl border border-white/10 p-3 text-sm text-white/70">
            <span className="flex-1">Could not refresh incoming transfers. Your saved tickets are still shown below.</span>
            <button type="button" onClick={() => transfers.refetch()} className="font-semibold text-cyan-400">Retry transfers</button>
          </div>
        ) : null}
        {isLoading ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                // Native drops entrance motion at the "lite" tier; on web the
                // same tier means `prefers-reduced-motion: reduce`, so the
                // skeleton stops pulsing rather than breathing at someone who
                // asked the OS for stillness.
                className={`h-[110px] rounded-2xl border border-white/8 bg-white/4 ${
                  motionTier === "lite" ? "" : "animate-pulse"
                }`}
              />
            ))}
          </div>
        ) : isError ? (
          <div className="flex flex-col items-center justify-center px-8 py-24 text-center">
            <Ticket size={48} color="rgba(255,255,255,0.15)" />
            <p className="mt-3 text-white/60">
              Failed to load tickets. Refresh to retry.
            </p>
            <button
              type="button"
              onClick={() => refetch()}
              className="mt-4 rounded-full bg-cyan-500 px-6 py-2 text-sm font-semibold text-black"
            >
              Retry
            </button>
          </div>
        ) : showEmpty ? (
          <div className="flex flex-col items-center justify-center px-8 py-24 text-center">
            <Ticket size={56} color={palette.hairline} />
            <p className="mt-4 text-lg font-semibold text-white">
              {activeTab === "past" ? "No past tickets" : "No tickets yet"}
            </p>
            <p className="mt-1 text-sm text-white/60">
              {activeTab === "past"
                ? "Tickets for events that have ended will appear here"
                : "Your purchased tickets will appear here"}
            </p>
            {activeTab === "upcoming" ? (
              <button
                type="button"
                onClick={() => router.push("/feed/events")}
                className="mt-6 rounded-full bg-cyan-500 px-6 py-3 font-semibold text-black"
              >
                Browse Events
              </button>
            ) : null}
          </div>
        ) : (
          <div
            ref={parentRef}
            className="overflow-y-auto"
            style={{ maxHeight: "calc(100dvh - 200px)" }}
          >
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                const row = rows[item.index];
                if (!row) return null;
                return (
                  <div
                    key={row.key}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${item.start}px)`,
                      paddingBottom: 12,
                    }}
                  >
                    {row.kind === "transfer" ? (
                      <PendingTransferCard
                        transfer={row.transfer}
                        onAction={handleTransferAction}
                      />
                    ) : (
                      <TicketCard
                        ticket={row.ticket}
                        viewerId={viewerId}
                        viewerAuthId={viewerAuthId}
                        transferringTicketIds={transferringTicketIds}
                        addonCount={
                          addonCountByEvent.get(String(row.ticket.event_id)) ??
                          0
                        }
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}

export default MyTicketsScreen;
