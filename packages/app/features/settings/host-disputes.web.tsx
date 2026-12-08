"use client";

/**
 * Host Disputes & Chargebacks — web (port of native
 * `app/settings/host-disputes.tsx`).
 *
 * Law 1 (data wiring is sacred): the list payload comes from the EXACT native
 * data flow — `usePaymentsStore` for `hostDisputes` / `hostDisputesLoading` /
 * setters and `hostDisputesApi.list()` to fetch, called inside the same load
 * effect as native. Status chips read from the same `DISPUTE_STATUS_CONFIG`
 * map keyed off `dispute.status`. Money via `formatCents` like native.
 *
 * Law 3: raw semantic HTML + Tailwind only (NativeWind interop off). No
 * View/Text. List = TanStack Virtual (never FlatList/FlashList). Tapping a row
 * opens the respond/detail kit `Dialog` (selected id lives in a Zustand store,
 * never useState). Status chips are badges, never pills. Sticky header titled
 * "Disputes", content max-w-2xl, bg #06070d, accent cyan #3FDCFF.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "solito/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  AlertTriangle,
  Clock,
  ShieldAlert,
  X,
} from "lucide-react";
import { Dialog } from "@dvnt/ui";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { usePaymentsStore } from "@dvnt/app/lib/stores/payments-store";
import { hostDisputesApi } from "@dvnt/app/lib/api/payments";
import type { Dispute } from "@dvnt/app/lib/types/payments";
import { useHostDisputesUIStore } from "./host-disputes-ui-store";

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function disputeAmount(dispute: Dispute): string {
  if (!Number.isSafeInteger(dispute.amountCents) || !/^[a-z]{3}$/i.test(dispute.currency)) return "Amount unavailable";
  const money = new Intl.NumberFormat(undefined, { style: "currency", currency: dispute.currency });
  return money.format(dispute.amountCents / 10 ** (money.resolvedOptions().maximumFractionDigits ?? 2));
}

function responseDeadline(value: string) {
  const date = new Date(value);
  return !Number.isFinite(date.getTime()) ? null : new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short",
  }).format(date);
}

function statusFor(dispute: Dispute) {
  return dispute.providerVerified !== true
    ? { bg: "rgba(107, 114, 128, 0.15)", text: "#D1D5DB", label: "Status unavailable" }
    : DISPUTE_STATUS_CONFIG[dispute.status] ?? { bg: "rgba(107, 114, 128, 0.15)", text: "#D1D5DB", label: "Status unavailable" };
}

function needsResponse(dispute: Dispute) {
  return dispute.providerVerified === true && dispute.actionRequired;
}

// Verbatim port of the native DISPUTE_STATUS_CONFIG map.
const DISPUTE_STATUS_CONFIG: Record<
  string,
  { bg: string; text: string; label: string }
> = {
  needs_response: {
    bg: "rgba(239, 68, 68, 0.15)",
    text: "#EF4444",
    label: "Needs Response",
  },
  warning_needs_response: {
    bg: "rgba(249, 115, 22, 0.15)",
    text: "#F97316",
    label: "Warning",
  },
  under_review: {
    bg: "rgba(59, 130, 246, 0.15)",
    text: "#3B82F6",
    label: "Under Review",
  },
  warning_under_review: {
    bg: "rgba(59, 130, 246, 0.15)",
    text: "#3B82F6",
    label: "Under Review",
  },
  won: {
    bg: "rgba(34, 197, 94, 0.15)",
    text: "#22C55E",
    label: "Won",
  },
  lost: {
    bg: "rgba(239, 68, 68, 0.15)",
    text: "#EF4444",
    label: "Lost",
  },
  charge_refunded: {
    bg: "rgba(168, 85, 247, 0.15)",
    text: "#A855F7",
    label: "Refunded",
  },
  warning_closed: {
    bg: "rgba(107, 114, 128, 0.15)",
    text: "#6B7280",
    label: "Closed",
  },
};

const ROW_HEIGHT = 122; // card + 12px gap (taller when action-required)

function DisputeCard({
  dispute,
  onPress,
}: {
  dispute: Dispute;
  onPress: () => void;
}) {
  const statusConfig = statusFor(dispute);
  const deadline = needsResponse(dispute) && dispute.evidenceDueBy ? responseDeadline(dispute.evidenceDueBy) : null;

  return (
    <button
      type="button"
      onClick={onPress}
      className="block w-full rounded-xl border border-white/10 bg-white/4 p-4 text-left hover:bg-white/6 focus-visible:outline-2 focus-visible:outline-cyan-300"
    >
      {/* Top row: amount + reason + status */}
      <span className="mb-2 flex items-start justify-between gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-white">
            {dispute.providerVerified === true ? disputeAmount(dispute) : "Disputed order"}
          </span>
          <span className="mt-0.5 block truncate text-xs text-white/60">
            {dispute.eventTitle || (dispute.orderId ? `Order ${dispute.orderId}` : "Connected Stripe account")}
          </span>
        </span>
        <span
          style={{ backgroundColor: statusConfig.bg, color: statusConfig.text }}
          className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-bold"
        >
          {statusConfig.label}
        </span>
      </span>

      {/* Action-required callout */}
      {needsResponse(dispute) ? (
        <span className="mt-1 flex items-center gap-2 rounded-xl bg-red-500/10 p-3">
          <AlertTriangle size={14} color="#EF4444" />
          <span className="flex-1 text-xs font-semibold text-red-400">
            {dispute.actionDescription || "Response required"}
          </span>
          <span className="text-xs text-red-300">{deadline ? `Due ${deadline}` : "Check Stripe for the deadline"}</span>
        </span>
      ) : null}

      {/* Footer: opened / resolved */}
      <span className="mt-2 flex items-center gap-3 border-t border-white/10 pt-2">
        <Clock size={12} color="#666" />
        <span className="text-xs text-white/60">
          Opened {formatDate(dispute.createdAt)}
        </span>
        {dispute.resolvedAt ? (
          <span className="text-xs text-white/60">
            • Resolved {formatDate(dispute.resolvedAt)}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function HostDisputesScreen() {
  const viewer = useAuthStore(s => s.authStatus === "authenticated" ? s.user?.id : null);
  const authStatus = useAuthStore(s => s.authStatus);
  if (!viewer) return <main className="p-6 text-sm text-white/80">{authStatus === "loading" ? "Loading Disputes…" : "Sign in to review disputes."}</main>;
  return <DisputeWorkspace key={viewer} />;
}

function DisputeWorkspace() {
  const router = useRouter();

  const [loaded, setLoaded] = useState<{ data: Dispute[]; incomplete: boolean } | null>(null);
  const [loadError, setLoadError] = useState(false);
  const disputesLoading = usePaymentsStore(s => s.hostDisputesLoading);
  const setHostDisputesLoading = usePaymentsStore(s => s.setHostDisputesLoading);
  const [reload, setReload] = useState(0);
  const selectedId = useHostDisputesUIStore(s => s.selectedId);
  const openDispute = useHostDisputesUIStore(s => s.open);
  const closeDispute = useHostDisputesUIStore(s => s.close);

  useEffect(() => {
    let current = true;
    setHostDisputesLoading(true);
    hostDisputesApi.list(undefined, { strict: true }).then(result => {
      if (current) setLoaded({ data: result.data, incomplete: result.coverageIncomplete !== false });
    }).catch(() => { if (current) setLoadError(true); }).finally(() => { if (current) setHostDisputesLoading(false); });
    return () => { current = false; setHostDisputesLoading(false); closeDispute(); };
  }, [closeDispute, reload, setHostDisputesLoading]);

  const hostDisputes = useMemo(() => [...(loaded?.data ?? [])].sort((a, b) => {
    const deadline = (d: Dispute) => d.evidenceDueBy ? Date.parse(d.evidenceDueBy) || Infinity : Infinity;
    if (needsResponse(a) !== needsResponse(b)) return Number(needsResponse(b)) - Number(needsResponse(a));
    if (needsResponse(a) && deadline(a) !== deadline(b)) return deadline(a) < deadline(b) ? -1 : 1;
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  }), [loaded]);
  const actionCount = hostDisputes.filter(needsResponse).length;
  const selected = selectedId ? hostDisputes.find(d => d.id === selectedId) ?? null : null;
  const selectedStatus = selected ? statusFor(selected) : null;
  const selectedDeadline = selected?.evidenceDueBy ? responseDeadline(selected.evidenceDueBy) : null;
  const selectedOrder = selected?.orderId ? String(selected.orderId) : null;

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: hostDisputes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  const showInitialLoading = !loaded && !loadError;
  const showEmpty = !!loaded && hostDisputes.length === 0;

  return (
    <div className="min-h-[100dvh] bg-[#06070d] text-white">
      {/* Sticky header */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between border-b border-white/8 bg-[#06070d]/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <span className="w-9" />
        <h1 className="text-[17px] font-semibold">Disputes</h1>
        <button
          onClick={() => router.back()}
          aria-label="Close"
          className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
        >
          <X size={18} color="#fff" />
        </button>
      </div>

      <main aria-busy={disputesLoading || showInitialLoading} className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6">
        <header className="mb-4 border-b border-white/10 pb-4">
          <h2 className="text-xl font-semibold">Dispute queue</h2>
          <p className="mt-1 text-sm text-white/75">{actionCount > 0
            ? `${actionCount} ${actionCount === 1 ? "case needs" : "cases need"} a response. Earliest deadline first.`
            : "Check the disputed order, response deadline, and current status."}</p>
        </header>
        {loadError || loaded?.incomplete ? (
          <div role="status" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/25 bg-amber-300/5 px-4 py-3">
            <p className="text-sm text-white/85">{loadError ? "Couldn’t load disputes. Try again before assuming no response is due." : "This list may be incomplete. Check Stripe for any additional cases or deadlines."}</p>
            <button type="button" onClick={() => { setLoaded(null); setLoadError(false); setReload(n => n + 1); }} className="min-h-11 rounded-lg px-2 text-sm font-semibold text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-200">Try again</button>
          </div>
        ) : null}
        {showInitialLoading ? (
          <div className="flex flex-col gap-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-[110px] animate-pulse rounded-2xl border border-white/8 bg-white/4"
              />
            ))}
          </div>
        ) : showEmpty ? (
          <div className="flex flex-col items-center justify-center px-8 py-24 text-center">
            <ShieldAlert size={56} color="rgba(255,255,255,0.1)" />
            <p className="mt-4 text-lg font-semibold text-white">{loaded?.incomplete ? "No cases loaded" : "No disputes found"}</p>
            <p className="mt-1 text-sm text-white/70">
              {loaded.incomplete ? "This isn’t a confirmed empty list." : "New cases will appear here with their response deadlines."}
            </p>
          </div>
        ) : loadError ? null : (
          <div
            ref={parentRef}
            className="overflow-y-auto"
            style={{ maxHeight: "calc(100dvh - 140px)" }}
          >
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((item) => {
                const dispute = hostDisputes[item.index];
                if (!dispute) return null;
                return (
                  <div
                    key={dispute.id}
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
                    <DisputeCard
                      dispute={dispute}
                      onPress={() => openDispute(dispute.id)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Respond / detail — kit Dialog */}
      <Dialog
        open={!!selected}
        onClose={closeDispute}
        title="Dispute details"
        footer={
          <>
            <button
              onClick={closeDispute}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white active:bg-white/5"
            >
              Close
            </button>
            {selectedOrder ? (
              <button type="button"
                onClick={() => { router.push(`/settings/order/${encodeURIComponent(selectedOrder)}`); closeDispute(); }}
                className="flex-1 rounded-xl bg-cyan-300 py-3 font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
              >
                View order
              </button>
            ) : null}
          </>
        }
      >
        {selected ? (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-lg font-bold text-white">
                {selected.providerVerified === true ? disputeAmount(selected) : "Disputed amount unavailable"}
              </span>
              {selectedStatus ? (
                <span
                  style={{
                    backgroundColor: selectedStatus.bg,
                    color: selectedStatus.text,
                  }}
                  className="rounded-full px-2.5 py-1 text-[10px] font-bold"
                >
                  {selectedStatus.label}
                </span>
              ) : null}
            </div>

            <p className="text-sm text-white/75">{selected.providerVerified === true ? selected.reason.replaceAll("_", " ") : "Stripe hasn’t confirmed this case in DVNT."}</p>

            {needsResponse(selected) ? (
              <div className="flex items-center gap-2 rounded-xl bg-red-500/10 p-3">
                <AlertTriangle size={14} color="#EF4444" />
                <span className="flex-1 text-xs font-semibold text-red-400">
                  {selected.actionDescription || "Response required"}
                </span>
                <span className="text-xs text-red-300">{selectedDeadline ? `Due ${selectedDeadline}` : "Check Stripe for the deadline"}</span>
              </div>
            ) : null}

            {needsResponse(selected) ? <p className="text-sm text-white/75">Gather the receipt, ticket delivery or check-in record, and any refund or cancellation messages. Submit relevant evidence in your connected Stripe dashboard.</p> : null}
            <div className="flex flex-col gap-1 border-t border-white/10 pt-3 text-xs text-white/70">
              <span>Opened {formatDate(selected.createdAt)}</span>
              {selected.resolvedAt ? (
                <span>Resolved {formatDate(selected.resolvedAt)}</span>
              ) : null}
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export default HostDisputesScreen;
