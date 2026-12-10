"use client";
import { color as tokenColor, semantic } from "@dvnt/app/lib/theme";
import { hasAdmissionPurpose, ticketCategoryLabel } from "@dvnt/app/lib/tickets/ticket-category";

/**
 * Event Attendees Screen — WEB port of the native host roster
 * (`app/(protected)/events/[id]/attendees.tsx`).
 *
 * Law 1 (data flow is sacred): consumes the EXACT same server contract as
 * native — `ticketsApi.getEventTicketsPaginated` via a TanStack
 * `useInfiniteQuery` keyed identically `["event-attendees", eventId, status,
 * search]`. Search keystrokes are debounced 200ms with `@tanstack/react-pacer`
 * (`useDebouncedValue`) just like native so we don't hammer the edge fn. The
 * server gates PII per role and returns the caller's effective `role`; we
 * surface the "scanner view" subtitle and the capacity count straight from the
 * response (`total`).
 *
 * Law 2 (web lists = TanStack Virtual): the roster renders through
 * `@tanstack/react-virtual` over a scroll container, with infinite scroll wired
 * off the last virtual item (mirrors home/screen.web.tsx) — never FlatList /
 * FlashList / LegendList.
 *
 * Law 3 (presentation): raw semantic HTML + Tailwind only (NativeWind interop is
 * off). Sticky glass header ("Attendees" + capacity) like legal-page.web.tsx,
 * user-row list like blocked.web.tsx, avatars are rounded squares (never
 * circles). Screen-local UI state (status filter + search input) lives in a
 * tiny Zustand store, never useState. Navigation via Solito; id via useParams.
 *
 * Comping is ported (it is the only way to add a guest to a private event —
 * `event_invites` is unwritten and there is no separate invite feature, so a
 * host on web previously had no way to put anyone on the list). Export CSV,
 * broadcast, and refund selection remain native-only.
 *
 * ponytail: the comp control is gated on the caller's effective `role` from
 * the roster response — owner or accepted admin, matching `bulk-comp-tickets`.
 * The server is still the authority; this only stops the UI promising a 403.
 */

import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useMemo, useRef, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { DoorContactLookup } from "./door-contact-lookup.web";
import { CompCancelModal } from "./ui/comp-cancel-modal";
import { useCompCancelStore } from "@dvnt/app/lib/stores/comp-cancel-store";
import { CompTicketsModal } from "./ui/comp-tickets-modal";
import { canCompTickets } from "@dvnt/app/lib/tickets/comp-recipients";
import { CardLink } from "@dvnt/app/components/ui/card-link.web";
import { useParams, useRouter } from "solito/navigation";
import { useInfiniteQuery } from "@tanstack/react-query";
import { useDebouncedValue } from "@tanstack/react-pacer";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Search,
  CheckCircle2,
  Circle,
  XCircle,
  ArrowLeftRight,
  Ban,
  X,
  Gift,
} from "lucide-react";
import { ticketsApi, type TicketRecord } from "@dvnt/app/lib/api/tickets";
import { tierAccent } from "@dvnt/app/lib/theme/tier-colors";
import {
  planAccent,
  planLabel as planLabelFor,
} from "@dvnt/app/lib/theme/plan-colors";
import {
  useAttendeesStore,
  type AttendeesStatusFilter,
} from "@dvnt/app/lib/stores/attendees-store";

const FILTERS: { value: AttendeesStatusFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Unscanned" },
  { value: "scanned", label: "Scanned" },
  { value: "refunded", label: "Refunded" },
  { value: "transfer_pending", label: "Transferring" },
  { value: "void", label: "Void" },
];

/**
 * A row that opens a profile is a link; a row for an attendee with no username
 * is not interactive at all and must not claim to be.
 */
function RowShell({
  username,
  children,
}: {
  username?: string | null;
  children: React.ReactNode;
}) {
  const className =
    "flex items-center gap-3 rounded-xl border border-white/8 bg-white/4 px-3 py-3";
  if (!username) return <div className={className}>{children}</div>;
  return (
    <CardLink
      href={`/profile/${username}`}
      ariaLabel={`Open @${username}'s profile`}
      className={`${className} cursor-pointer active:bg-white/6`}
    >
      {children}
    </CardLink>
  );
}

function statusBadge(status: string, category?: string | null): {
  Icon: typeof CheckCircle2;
  color: string;
  label: string;
} {
  switch (status) {
    case "scanned":
      return { Icon: CheckCircle2, color: semantic.success, label: hasAdmissionPurpose(category) ? "Scanned" : "Redeemed" };
    case "refunded":
      return { Icon: XCircle, color: tokenColor.signal, label: "Refunded" };
    case "transfer_pending":
      return { Icon: ArrowLeftRight, color: "#F59E0B", label: "Transferring" };
    case "void":
      return { Icon: Ban, color: tokenColor.textFaint, label: "Void" };
    case "active":
    default:
      return {
        Icon: Circle,
        color: "rgba(255,255,255,0.45)",
        label: hasAdmissionPurpose(category) ? "Unscanned" : "Unredeemed",
      };
  }
}

const ROW_HEIGHT = 84; // 72px row + 12px gap

function AttendeeRow({ item }: { item: TicketRecord }) {
  const router = useRouter();
  const { Icon, color, label } = statusBadge(item.status, item.category);
  const tier = item.ticket_type_name || ticketCategoryLabel(item.category);
  const gaColor = tierAccent("ga");
  // Native long-presses to a selection refund flow; on web a row click that
  // resolves to a known username opens the profile (project nav convention).
  const username = item.username;
  // Same trap as the dashboard had: `username` is not a field the roster
  // returns. `holder_name` is what get-event-tickets resolves server-side, so
  // without it every row fell back to a truncated ticket id and nobody on the
  // list had a name.
  const holder = item.holder_name || null;
  const displayName = username
    ? `@${username}`
    : holder || `Ticket ${String(item.id).slice(0, 8)}`;
  const initial = (username || holder || item.qr_token || "?")
    .slice(0, 1)
    .toUpperCase();
  const planKey = item.membership_tier?.planKey ?? null;
  // `free` carries no badge — only a paid tier is worth a chip.
  const planLabel =
    planKey && planKey !== "free" ? planLabelFor(planKey) : null;
  const planColor = planAccent(planKey);

  return (
    // Only a row that goes somewhere is interactive. This was
    // `role="button"` with no tabIndex and no key handler, so it announced as
    // a button, could not be focused or activated from a keyboard, and said
    // "button" even for an attendee with no profile to open.
    <RowShell username={username}>
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/6 text-[13px] font-bold tracking-wide text-white/70">
        {initial}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-white">{displayName}</p>
        <div className="mt-1 flex items-center gap-2">
          <span
            className="rounded-lg border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
            style={{ borderColor: gaColor, color: gaColor }}
          >
            {tier}{!hasAdmissionPurpose(item.category) ? " · No admission" : ""}
          </span>
          {/* SUBSCRIPTION tier — a different axis from the ticket tier beside
              it, so it gets its own palette (plan-colors, never tier-colors).
              Absent for guests and free members: rendered as nothing at all,
              not a "Free" chip, so no one reads as lesser on a host's roster. */}
          {planLabel ? (
            <span
              className="rounded-lg px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide"
              style={{ backgroundColor: `${planColor}22`, color: planColor }}
            >
              {planLabel}
            </span>
          ) : null}
          {item.purchase_amount_cents != null ? (
            <span className="text-[13px] text-white/40">
              ${(item.purchase_amount_cents / 100).toFixed(2)}
            </span>
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-0.5">
        <span
          className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide"
          style={{ color }}
        >
          <Icon size={14} color={color} />
          {label}
        </span>
        {item.checked_in_at ? (
          <span className="text-[13px] text-white/40">
            {new Date(item.checked_in_at).toLocaleTimeString("en-US", {
              hour: "numeric",
              minute: "2-digit",
            })}
          </span>
        ) : null}
      </div>
    </RowShell>
  );
}

export function AttendeesScreen() {
  const params = useParams();
  const user = useAuthStore(s => s.user);
  const accountKey = user ? `${user.id}:${user.authId || ""}` : "";
  const eventId = parseInt(String((params as any)?.id || "0"), 10);
  return <ScopedAttendees key={`${eventId}:${accountKey}`} accountKey={accountKey} />;
}
function ScopedAttendees({ accountKey }: { accountKey: string }) {
  const params = useParams();
  const router = useRouter();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawId = String((params as any)?.id ?? "");
  const eventId = parseInt(rawId || "0", 10);

  const scope = `${eventId}:${accountKey}`;
  const rosterScope = useAttendeesStore(s => s.rosterScope);
  const setRosterScope = useAttendeesStore(s => s.setRosterScope);
  useEffect(() => { setRosterScope(scope); }, [scope, setRosterScope]);
  const scopeReady = rosterScope === scope;
  const storedStatus = useAttendeesStore((s) => s.statusFilter);
  const statusFilter = scopeReady ? storedStatus : "all";
  const setStatusFilter = useAttendeesStore((s) => s.setStatusFilter);
  const storedSearch = useAttendeesStore((s) => s.searchInput);
  const searchInput = scopeReady ? storedSearch : "";
  const setSearchInput = useAttendeesStore((s) => s.setSearchInput);
  const compOpen = useAttendeesStore((s) => s.compOpen);
  const openComp = useAttendeesStore((s) => s.openComp);
  const closeComp = useAttendeesStore((s) => s.closeComp);
  const queryClient = useQueryClient();

  // Debounce 200ms so each keystroke doesn't hit the edge fn (mirrors native).
  const [searchDebounced] = useDebouncedValue(searchInput, { wait: 200 });

  const query = useInfiniteQuery({
    queryKey: [
      "event-attendees",
      eventId,
      accountKey,
      statusFilter,
      searchDebounced.trim(),
    ],
    queryFn: ({ pageParam = 1 }) =>
      ticketsApi.getEventTicketsPaginated(String(eventId), {
        page: pageParam as number,
        pageSize: 50,
        status: statusFilter,
        search: searchDebounced.trim(),
      }),
    getNextPageParam: (last) => (last.hasMore ? last.page + 1 : undefined),
    initialPageParam: 1,
    enabled: !!accountKey && scopeReady && Number.isFinite(eventId) && eventId > 0,
  });

  const pendingSearch = !scopeReady || searchInput.trim() !== searchDebounced.trim();
  const resultsKnown = !!accountKey && !pendingSearch && !query.isError;
  const flat = useMemo(
    () => resultsKnown ? query.data?.pages.flatMap((p) => p.tickets) ?? [] : [],
    [query.data, resultsKnown],
  );
  const total = resultsKnown ? query.data?.pages[query.data.pages.length - 1]?.total ?? null : null;
  const role = resultsKnown ? query.data?.pages[0]?.role ?? null : null;
  const canComp = canCompTickets(role);

  const search = searchDebounced.trim();

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: flat.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  // Infinite scroll off the last virtual item (mirrors home/screen.web.tsx).
  const items = virtualizer.getVirtualItems();
  useEffect(() => {
    const last = items[items.length - 1];
    if (
      last &&
      last.index >= flat.length - 6 &&
      query.hasNextPage &&
      !query.isFetchingNextPage
    ) {
      query.fetchNextPage();
    }
  }, [items, flat.length, query]);

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {/* Sticky glass header — title + capacity / role subtitle. */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <div className="min-w-0">
          <h1 className="text-[17px] font-semibold leading-tight">Attendees</h1>
          {total != null ? (
            <p className="mt-0.5 text-xs text-white/45">
              {total} {searchInput.trim() || statusFilter !== "all" ? "matching tickets" : "tickets"}
              {role === "scanner" ? " · scanner view" : ""}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canComp ? (
            <button
              onClick={openComp}
              aria-label="Comp tickets"
              className="flex h-9 items-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-400/12 px-3 text-[13px] font-semibold text-cyan-200 active:scale-95"
            >
              <Gift size={16} />
              Comp
            </button>
          ) : null}
          <button
            onClick={() => router.back()}
            aria-label="Close"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
          >
            <X size={18} color={semantic.text} />
          </button>
        </div>
      </div>

      <main className="mx-auto w-full max-w-2xl px-4 py-4">
        {role ? <DoorContactLookup eventId={String(eventId)} /> : null}

        {/* Historical partial name, username and ticket ID search. */}
        <div className="flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2">
          <Search size={16} color="rgba(255,255,255,0.45)" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search name, @username, or ticket ID"
          maxLength={200}
            aria-label="Search attendees by name, username, or ticket ID"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent text-[15px] text-white placeholder:text-white/35 outline-none"
          />
          {searchInput ? <button aria-label="Clear attendee search" onClick={() => setSearchInput("")}><X size={16} /></button> : null}
        </div>

        {/* Filter chips */}
        <div className="flex flex-wrap gap-2 py-3">
          {FILTERS.map((f) => {
            const selected = statusFilter === f.value;
            return (
              <button
                key={f.value}
                onClick={() => setStatusFilter(f.value)}
                aria-pressed={selected}
                className={`rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors ${
                  selected
                    ? "border-white bg-white text-black"
                    : "border-white/12 text-white/70 active:bg-white/5"
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        {/* List / states */}
        {pendingSearch || query.isLoading || !accountKey ? (
          <div className="flex flex-col items-center justify-center py-24">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-cyan-500" />
            <p className="mt-4 text-sm text-white/40">Loading attendees...</p>
          </div>
        ) : query.isError ? (
          <div className="py-24 text-center">
            <p className="text-[13px] text-white/40">
              Couldn&apos;t load attendees. Try again.
            </p>
            <button
              onClick={() => query.refetch()}
              className="mt-4 rounded-lg bg-white/8 px-4 py-2 text-sm font-semibold text-white active:bg-white/12"
            >
              Retry
            </button>
          </div>
        ) : flat.length === 0 ? (
          <div className="py-24 text-center">
            <p className="text-[13px] text-white/40">
              {search
                ? `No matches for "${search}".`
                : "No attendees in this filter yet."}
            </p>
          </div>
        ) : (
          <div
            ref={parentRef}
            className="overflow-y-auto"
            style={{ maxHeight: "calc(100dvh - 220px)" }}
          >
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {items.map((vItem) => {
                const item = flat[vItem.index];
                if (!item) return null;
                return (
                  <div
                    key={item.id}
                    data-index={vItem.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${vItem.start}px)`,
                      paddingBottom: 12,
                    }}
                  >
                    <AttendeeRow item={item} />
                    {role === "owner" && item.organizer_free_cancel ? (
                      <button
                        type="button"
                        onClick={() => useCompCancelStore.getState().open(item)}
                        className="mt-1 rounded-lg px-3 py-2 text-sm text-red-300 hover:bg-white/5"
                      >
                        {item.organizer_free_cancel.eligible
                          ? "Cancel free ticket"
                          : "Review cancellation eligibility"}
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {query.isFetchingNextPage ? (
              <div className="flex justify-center py-4">
                <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-white/60" />
              </div>
            ) : null}
          </div>
        )}
      </main>

      {role === "owner" ? <CompCancelModal eventId={eventId} /> : null}
      {/* Mounted only for a host who may actually comp, so nobody else's
          browser even asks for the tier list. */}
      {canComp ? (
        <CompTicketsModal
          visible={compOpen}
          onClose={closeComp}
          eventId={eventId}
          onSuccess={() =>
            queryClient.invalidateQueries({
              queryKey: ["event-attendees", eventId],
            })
          }
        />
      ) : null}
    </div>
  );
}

export default AttendeesScreen;
