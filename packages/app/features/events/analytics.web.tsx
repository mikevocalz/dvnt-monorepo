"use client";
import { settlementSummaryLines } from "@dvnt/app/lib/payments/settlement-status";


/**
 * Event Analytics — Organizer Dashboard — WEB port of native
 * `app/(protected)/events/[id]/analytics.tsx`.
 *
 * Law 1 (data flow is sacred): consumes the EXACT same server contract as
 * native — `eventAnalyticsApi.getSummary(eventId, month)` via TanStack `useQuery`
 * keyed by event, month and viewer (staleTime 30s). CSV export
 * reuses the same `eventAnalyticsApi.getAttendees` + `attendeesToCsv` pipeline;
 * on web the CSV is downloaded via an object URL instead of expo-sharing.
 * Money is formatted with `formatCents` from the fee-calculator.
 *
 * Law 3 (presentation): raw semantic HTML + Tailwind only (NativeWind interop
 * is off) — no <View>/<Text>. Sticky glass header ("Analytics") like
 * legal-page.web.tsx; stat cards like host-payments.web.tsx. Charts are NOT a
 * native chart lib — tier sell-through is a CSS flex bar, the revenue split is
 * an inline <svg> donut, and ticket-status is an inline <svg> stacked bar.
 * Screen-local UI state (view tab + export busy flag) lives in a tiny Zustand
 * store, never useState. Navigation via Solito; id via useParams. bg #06070d,
 * accent cyan #3FDCFF, content max-w-2xl. No pill shapes.
 */

import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { useCallback } from "react";
import { useParams, useRouter } from "solito/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  DollarSign,
  Ticket,
  CheckCircle2,
  TrendingUp,
  Tag,
  AlertCircle,
  Download,
} from "lucide-react";
import {
  eventAnalyticsApi,
  resolveAttendanceBreakdown,
  attendeesToCsv,
  type EventAnalyticsSummary,
} from "@dvnt/app/lib/api/event-analytics";
import {
  promotersApi,
  type PromoterLeaderboardRow,
} from "@dvnt/app/lib/api/promoters";
import { formatCents } from "@dvnt/app/lib/stripe/fee-calculator";
import { currentAccountingMonth, useEventAnalyticsStore } from "@dvnt/app/lib/stores/event-analytics-store";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";

function formatPercent(n: number): string {
  return `${Math.round(n)}%`;
}

function StatCard({
  icon,
  iconColor,
  label,
  value,
  sublabel,
}: {
  icon: React.ReactNode;
  iconColor: string;
  label: string;
  value: string;
  sublabel?: string;
}) {
  return (
    <div className="flex-1 rounded-2xl border border-white/10 bg-white/4 p-4">
      <div
        className="mb-1.5 flex h-7 w-7 items-center justify-center rounded-lg"
        style={{ backgroundColor: `${iconColor}22` }}
      >
        {icon}
      </div>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-white/40">
        {label}
      </p>
      <p className="mt-0.5 text-2xl font-extrabold text-white">{value}</p>
      {sublabel ? (
        <p className="text-xs font-medium text-white/60">{sublabel}</p>
      ) : null}
    </div>
  );
}

// CSS bar chart — tier sell-through rendered as a flex div with width %.
function ProgressBar({ percent, color }: { percent: number; color: string }) {
  const clamped = Math.min(100, Math.max(0, percent));
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
      <div
        className="h-full rounded-full"
        style={{ width: `${clamped}%`, backgroundColor: color }}
      />
    </div>
  );
}

// SVG donut chart — gross / fees / refunds revenue split. No chart lib.
function RevenueDonut({
  segments,
}: {
  segments: { label: string; value: number; color: string }[];
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  const r = 42;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="flex items-center gap-5">
      <svg width="120" height="120" viewBox="0 0 120 120" className="shrink-0">
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="rgba(255,255,255,0.06)"
          strokeWidth="14"
        />
        {total > 0
          ? segments.map((seg) => {
              const frac = Math.max(0, seg.value) / total;
              const dash = frac * c;
              const el = (
                <circle
                  key={seg.label}
                  cx="60"
                  cy="60"
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth="14"
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={-offset}
                  transform="rotate(-90 60 60)"
                />
              );
              offset += dash;
              return el;
            })
          : null}
      </svg>
      <div className="flex flex-col gap-2">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center gap-2">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: seg.color }}
            />
            <span className="text-xs text-white/60">{seg.label}</span>
            <span className="text-xs font-semibold text-white">
              {formatCents(seg.value)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

// SVG stacked bar — ticket status distribution. No chart lib.
function StatusBar({
  segments,
}: {
  segments: { label: string; value: number; color: string }[];
}) {
  const total = segments.reduce((s, x) => s + Math.max(0, x.value), 0);
  let x = 0;
  const W = 320;
  return (
    <div>
      <svg
        width="100%"
        height="20"
        viewBox={`0 0 ${W} 20`}
        preserveAspectRatio="none"
        className="w-full"
      >
        <rect x="0" y="0" width={W} height="20" rx="6" fill="rgba(255,255,255,0.06)" />
        {total > 0
          ? segments.map((seg) => {
              const w = (Math.max(0, seg.value) / total) * W;
              const el = (
                <rect
                  key={seg.label}
                  x={x}
                  y="0"
                  width={Math.max(0, w)}
                  height="20"
                  fill={seg.color}
                />
              );
              x += w;
              return el;
            })
          : null}
      </svg>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2">
        {segments.map((seg) => (
          <div key={seg.label} className="flex items-center gap-1.5">
            <span
              className="h-2.5 w-2.5 rounded-sm"
              style={{ backgroundColor: seg.color }}
            />
            <span className="text-xs text-white/60">{seg.label}</span>
            <span className="text-xs font-semibold text-white">{seg.value}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function EventAnalyticsScreen() {
  const params = useParams();
  const router = useRouter();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const eventId = String((params as any)?.id ?? "");

  const tab = useEventAnalyticsStore((s) => s.tab);
  const setTab = useEventAnalyticsStore((s) => s.setTab);
  const isExporting = useEventAnalyticsStore((s) => s.isExporting);
  const setExporting = useEventAnalyticsStore((s) => s.setExporting);
  const viewerId = useAuthStore((s) => s.user?.authId ?? s.user?.id ?? null);
  const authenticated = useAuthStore((s) => s.isAuthenticated);
  const roleQuery = useEventRole(eventId);
  const canView = authenticated && !!viewerId && roleQuery.hasResolved && !roleQuery.isPaused && !roleQuery.isError &&
    (roleQuery.role === "owner" || roleQuery.role === "admin");
  const month = useEventAnalyticsStore((s) => s.month);
  const setMonth = useEventAnalyticsStore((s) => s.setMonth);

  const { data, isLoading, isError, refetch, isRefetching, fetchStatus } =
    useQuery<EventAnalyticsSummary | null>({
      queryKey: ["event-analytics", eventId, month, viewerId],
      queryFn: () => eventAnalyticsApi.getSummary(eventId, month),
      enabled: !!eventId && canView,
      staleTime: 30 * 1000,
    });

  // Promoter leaderboard (WS-4) — ranked server-side by NET ledger
  // earnings (single ledger query in manage-promoters). No client
  // re-math beyond formatting, so this section always matches the
  // ledger exactly.
  const leaderboardQuery = useQuery<PromoterLeaderboardRow[]>({
    queryKey: ["event-promoter-leaderboard", eventId, viewerId],
    queryFn: () => promotersApi.leaderboard(parseInt(eventId, 10)),
    enabled: !!eventId && canView,
    staleTime: 30 * 1000,
  });

  const promoterLeaderboard = canView && leaderboardQuery.isSuccess &&
    leaderboardQuery.fetchStatus !== "paused" ? leaderboardQuery.data : undefined;
  const canShowData = canView && !isError && fetchStatus !== "paused" && !!data;

  const handleExportAttendees = useCallback(async () => {
    if (!eventId || isExporting || !canShowData) return;
    setExporting(true);
    try {
      const assertSession = () => {
        const current = useAuthStore.getState();
        if (!current.isAuthenticated || (current.user?.authId ?? current.user?.id ?? null) !== viewerId) {
          throw new Error("Your account changed. Reopen analytics before exporting.");
        }
      };
      const fresh = await roleQuery.refetch();
      assertSession();
      if (!fresh.isSuccess || fresh.fetchStatus === "paused" ||
          (fresh.data !== "owner" && fresh.data !== "admin")) {
        throw new Error("Your event access changed. Reopen analytics before exporting.");
      }
      const result = await eventAnalyticsApi.getAttendees(eventId, { includePhone: true });
      assertSession();
      if (result?.includesPhone !== true) throw new Error("Attendee export unavailable");
      if (result.attendees.length === 0) {
        if (typeof window !== "undefined") {
          window.alert("No attendees yet. Once tickets are sold, you can export the list here.");
        }
        return;
      }
      const csv = attendeesToCsv(result.attendees, { includePhone: true });
      const safeTitle = (result.title || "event")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 40);
      const filename = `${safeTitle || "event"}-attendees-${eventId}.csv`;
      if (typeof window !== "undefined") {
        assertSession();
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      }
    } catch (err) {
      console.error("[EventAnalytics] export error:", err);
      if (typeof window !== "undefined") {
        window.alert("Couldn't generate the attendee CSV. Try again.");
      }
    } finally {
      setExporting(false);
    }
  }, [eventId, isExporting, setExporting, canShowData, viewerId, roleQuery.refetch]);

  const Header = (
    <div
      className="sticky top-0 z-20 flex items-center gap-4 border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur"
      style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
    >
      <button
        onClick={() => router.back()}
        aria-label="Back"
        className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
      >
        <ArrowLeft size={18} color={semantic.text} />
      </button>
      <h1 className="min-w-0 flex-1 truncate text-[17px] font-semibold">
        {canShowData ? data?.title || "Analytics" : "Analytics"}
      </h1>
      <button
        onClick={handleExportAttendees}
        disabled={isExporting || !canShowData}
        aria-label="Export attendees as CSV"
        className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95 disabled:opacity-40"
      >
        <Download size={18} color={semantic.text} />
      </button>
    </div>
  );

  if (authenticated && !roleQuery.isPaused && (roleQuery.isPending || (canView && isLoading && !data))) {
    return (
      <div className="min-h-[100dvh] bg-ink text-white">
        {Header}
        <div className="flex flex-col items-center justify-center py-24">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-cyan-500" />
          <p className="mt-4 text-sm text-white/60">Loading analytics...</p>
        </div>
      </div>
    );
  }

  if (!canShowData || !data) {
    return (
      <div className="min-h-[100dvh] bg-ink text-white">
        {Header}
        <div className="flex flex-col items-center justify-center gap-2.5 px-10 py-24 text-center">
          <AlertCircle size={40} color={palette.textFaint} />
          <p className="mt-1.5 text-lg font-bold text-white">
            Analytics unavailable
          </p>
          <p className="text-[13px] leading-5 text-white/60">
            We couldn't load this event's numbers.
          </p>
          <button
            onClick={() => canView ? refetch() : roleQuery.refetch()}
            className="mt-3.5 rounded-xl border border-white/10 px-4 py-2.5 text-sm font-semibold text-white active:bg-white/5"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  const { revenue, monthlyPlatformFees, ticketStats, tiers, promoCodes } = data;
  const attendanceBreakdown = resolveAttendanceBreakdown(data);
  const checkInPercent =
    ticketStats.total > 0
      ? (ticketStats.checkedIn / ticketStats.total) * 100
      : 0;
  const remainingTickets = tiers.reduce((sum, t) => sum + t.remaining, 0);
  const totalCapacity = tiers.reduce((sum, t) => sum + t.quantityTotal, 0);

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {Header}

      <main className="mx-auto w-full max-w-2xl px-4 pb-12">
<section className="my-4 rounded-2xl border border-white/10 p-4"><h2 className="font-semibold">Settlement status</h2>
          {settlementSummaryLines(data.settlement, "organizer").map((line, i) => <p key={i} className="mt-1 text-sm text-white/60">{line}</p>)}
          <p className="mt-2 text-xs text-white/40">Amounts are gross transfers; bank totals may be reduced by fees or adjustments.</p></section>
        {/* ── Top-line stats ── */}
        <div className="mt-4 flex gap-3">
          <StatCard
            icon={<DollarSign size={16} color={semantic.success} />}
            iconColor={semantic.success}
            label="Net revenue"
            value={formatCents(revenue.netCents)}
            sublabel={`Gross ${formatCents(revenue.grossCents)}`}
          />
          <StatCard
            icon={<Ticket size={16} color="#3b82f6" />}
            iconColor="#3b82f6"
            label="Tickets issued"
            value={String(ticketStats.total)}
            sublabel={
              totalCapacity > 0 ? `${remainingTickets} tier inventory remaining` : undefined
            }
          />
        </div>
        <div className="mt-3 flex gap-3">
          <StatCard
            icon={<CheckCircle2 size={16} color={palette.violet} />}
            iconColor={palette.violet}
            label="Checked in"
            value={`${ticketStats.checkedIn} / ${ticketStats.total}`}
            sublabel={formatPercent(checkInPercent)}
          />
          <StatCard
            icon={<TrendingUp size={16} color="#f59e0b" />}
            iconColor="#f59e0b"
            label="Stripe costs · event lifetime"
            value={formatCents(revenue.stripeFeeCents)}
            sublabel="Not the monthly platform-fee total"
          />
        </div>

        {/* Order-ledger accounting. This is distinct from organizer lifetime estimates. */}
        <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white">DVNT platform fees · monthly</h2>
              <p className="text-xs text-white/50">New York accounting month · paid orders only</p>
            </div>
            <input type="month" aria-label="Accounting month" value={month}
              max={currentAccountingMonth()} min="2026-01"
              onChange={(e) => setMonth(e.target.value)}
              className="min-w-0 rounded-lg border border-white/15 bg-[#10131d] px-2 py-2 text-sm text-white" />
          </div>
          {monthlyPlatformFees && monthlyPlatformFees.month === month ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                {[
                  ["Buyer-side fees", monthlyPlatformFees.buyerFeeCents],
                  ["Organizer-side fees", monthlyPlatformFees.organizerFeeCents],
                  ["Gross DVNT fees", monthlyPlatformFees.grossPlatformFeeCents],
                  ["Stripe processing", monthlyPlatformFees.stripeFeeCents],
                ].map(([label, cents]) => (
                  <div key={String(label)}>
                    <p className="text-xs text-white/50">{label}</p>
                    <p className="text-lg font-bold text-white">{formatCents(Number(cents))}</p>
                  </div>
                ))}
              </div>
              <div className="mt-4 border-t border-white/10 pt-3">
                <p className="text-xs text-white/60">Provisional DVNT fees after Stripe</p>
                <p className="text-2xl font-extrabold text-info">{formatCents(monthlyPlatformFees.afterStripeFeeCents)}</p>
                <p className="mt-2 text-xs leading-5 text-white/50">
                  {monthlyPlatformFees.paidOrders} paid-status orders · {monthlyPlatformFees.chargedOrders} charged checkouts.
                  {monthlyPlatformFees.excludedPartiallyRefundedOrders > 0
                    ? ` ${monthlyPlatformFees.excludedPartiallyRefundedOrders} partially refunded order(s) excluded pending fee-reversal reconciliation.`
                    : ""}
                  {" "}Refund reversals, credits and other deductions are not reconciled.
                  {" "}This is not verified settled proceeds or a developer payout.
                </p>
                <p className="mt-1 text-[11px] text-white/40">Checked {new Date(monthlyPlatformFees.asOf).toLocaleString()}</p>
              </div>
            </>
          ) : (
            <p className="text-xs text-amber-300">Monthly platform-fee ledger unavailable. Do not use the legacy event estimate for payouts.</p>
          )}
        </section>

        {/* ── Attendance source breakdown (host-only) ── */}
        <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
          <p className="mb-3 text-sm font-bold tracking-wide text-white">
            Attendance
          </p>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <p className="text-xs text-white/45">RSVP people</p>
              <p className="mt-1 text-xl font-bold text-white">{attendanceBreakdown.rsvp}</p>
            </div>
            <div>
              <p className="text-xs text-white/45">Paid tickets</p>
              <p className="mt-1 text-xl font-bold text-white">{attendanceBreakdown.paid}</p>
            </div>
            <div>
              <p className="text-xs text-white/45">Going</p>
              <p className="mt-1 text-xl font-bold text-white">{attendanceBreakdown.total}</p>
            </div>
          </div>
          <p className="mt-3 text-xs leading-5 text-white/40">
            Going counts valid ticket units (including free/comp) plus RSVP-only guests. Refunded and cancelled tickets are excluded; issued tickets above include their history.
          </p>
        </section>

        {/* ── Revenue split (SVG donut chart) ── */}
        <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
          <p className="mb-3 text-sm font-bold tracking-wide text-white">
            Organizer revenue split · event lifetime
          </p>
          <RevenueDonut
            segments={[
              { label: "Net", value: revenue.netCents, color: semantic.success },
              { label: "Organizer-side fee estimate", value: revenue.dvntFeeCents, color: "#f59e0b" },
              { label: "Refunds", value: revenue.refundsCents, color: semantic.danger },
            ]}
          />
          <p className="mt-3 text-xs leading-5 text-white/50">
            Stripe processing is tracked separately from DVNT's platform fee and does not reduce the organizer payout shown as Net.
          </p>
        </section>

        {/* ── View tab toggle (zustand) — no pill shapes ── */}
        <div className="mt-4 flex gap-2 border-b border-white/8">
          <button
            onClick={() => setTab("overview")}
            className={`-mb-px border-b-2 px-1 pb-2 text-sm font-semibold ${
              tab === "overview"
                ? "border-info text-white"
                : "border-transparent text-white/50"
            }`}
          >
            Status
          </button>
          <button
            onClick={() => setTab("tiers")}
            className={`-mb-px border-b-2 px-1 pb-2 text-sm font-semibold ${
              tab === "tiers"
                ? "border-info text-white"
                : "border-transparent text-white/50"
            }`}
          >
            Tier performance
          </button>
        </div>

        {tab === "overview" ? (
          /* ── Ticket status breakdown (SVG stacked bar) ── */
          <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
            <p className="mb-3 text-sm font-bold tracking-wide text-white">
              Ticket status
            </p>
            <StatusBar
              segments={[
                { label: "Active", value: ticketStats.active, color: semantic.success },
                { label: "Checked in", value: ticketStats.checkedIn, color: palette.violet },
                { label: "Refunded", value: ticketStats.refunded, color: semantic.danger },
                { label: "Pending transfer", value: ticketStats.transferPending, color: "#f59e0b" },
                { label: "Void", value: ticketStats.void, color: palette.textFaint },
              ]}
            />
          </section>
        ) : (
          /* ── Per-tier breakdown (CSS bar charts) ── */
          <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
            <p className="mb-3 text-sm font-bold tracking-wide text-white">
              Tier performance
            </p>
            {tiers.length === 0 ? (
              <p className="text-[13px] text-white/60">
                No ticket tiers configured.
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                {tiers.map((tier) => {
                  const accent =
                    tier.percentSold >= 100
                      ? semantic.danger
                      : tier.percentSold >= 75
                        ? "#f59e0b"
                        : semantic.success;
                  return (
                    <div key={tier.id} className="flex flex-col gap-1.5 py-1.5">
                      <div className="flex items-center justify-between">
                        <p className="mr-3 min-w-0 flex-1 truncate text-sm font-semibold text-white">
                          {tier.name}
                        </p>
                        <p className="text-sm font-bold text-white">
                          {formatCents(tier.revenueCents)}
                        </p>
                      </div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs text-white/60">
                          {formatCents(tier.priceCents)} · {tier.quantitySold}/
                          {tier.quantityTotal} sold
                        </span>
                        <span
                          className="text-xs font-semibold"
                          style={{
                            color:
                              tier.percentSold >= 100
                                ? semantic.danger
                                : palette.textDim,
                          }}
                        >
                          {formatPercent(tier.percentSold)}
                        </span>
                      </div>
                      <ProgressBar percent={tier.percentSold} color={accent} />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {/* ── Promo codes ── */}
        {promoCodes.length > 0 ? (
          <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
            <p className="mb-3 text-sm font-bold tracking-wide text-white">
              Top promo codes
            </p>
            <div className="flex flex-col">
              {promoCodes.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between border-b border-white/8 py-2 last:border-0"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <Tag size={14} color={palette.textFaint} />
                    <span className="text-[13px] font-bold tracking-wide text-white">
                      {p.code}
                    </span>
                    <span className="text-xs text-white/60">
                      {p.discountType === "percent"
                        ? `${p.discountValue}% off`
                        : `${formatCents(p.discountValue)} off`}
                    </span>
                  </div>
                  <span className="text-[13px] font-bold text-white">
                    {p.usesCount}
                    {p.maxUses ? ` / ${p.maxUses}` : ""}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* ── Promoter leaderboard (WS-4) — ledger-exact ranking ── */}
        {promoterLeaderboard && promoterLeaderboard.length > 0 ? (
          <section className="mt-4 rounded-2xl border border-white/10 bg-white/4 p-4">
            <p className="mb-3 text-sm font-bold tracking-wide text-white">
              Promoter leaderboard
            </p>
            <div className="flex flex-col">
              {promoterLeaderboard.map((row, i) => (
                <div
                  key={row.promoterId}
                  className="flex items-center justify-between border-b border-white/8 py-2 last:border-0"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <span
                      className="w-5 shrink-0 text-center font-mono text-[13px] font-bold"
                      style={{
                        color: i === 0 ? palette.gold : palette.textFaint,
                      }}
                    >
                      {i + 1}
                    </span>
                    <span className="truncate text-[13px] font-semibold text-white">
                      {row.displayName}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tracking-wide text-accent">
                      {row.code}
                    </span>
                    {row.status === "paused" ? (
                      <span className="shrink-0 text-[11px] uppercase tracking-wide text-white/35">
                        paused
                      </span>
                    ) : null}
                  </div>
                  <span
                    className="shrink-0 font-mono text-[13px] font-bold"
                    style={{
                      color: row.earnedCents >= 0 ? semantic.success : semantic.danger,
                    }}
                  >
                    {formatCents(row.earnedCents)}
                  </span>
                </div>
              ))}
            </div>
            <p className="mt-3 text-[11px] leading-4 text-white/35">
              Net rev-share earned (earnings − reversals), straight off the
              promoter ledger.
            </p>
          </section>
        ) : null}

        {/* ── Refund footer ── */}
        {revenue.refundsCents > 0 ? (
          <p className="mt-5 px-5 text-center text-[11px] text-white/60">
            {formatCents(revenue.refundsCents)} refunded to attendees.
            {revenue.calculatedAt
              ? `  ·  Updated ${new Date(revenue.calculatedAt).toLocaleString()}`
              : ""}
          </p>
        ) : null}

        {isRefetching ? (
          <p className="mt-4 text-center text-xs text-white/40">Refreshing…</p>
        ) : null}
      </main>
    </div>
  );
}

export default EventAnalyticsScreen;
