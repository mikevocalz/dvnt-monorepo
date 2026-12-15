"use client";

/**
 * Host Disputes — web. The organizer's dispute queue: cases needing a
 * response first, earliest deadline first, each with its verified amount,
 * deadline (with time zone) and what to gather. Evidence is submitted in the
 * connected Stripe dashboard; DVNT never submits or closes a dispute.
 *
 * Data: `hostDisputesApi.list(undefined, { strict: true })` so a failed load
 * shows an error, never an empty list. Presentation rules live in
 * `lib/payments/organizer-disputes` (shared with native). Loaded data and the
 * selected case live in `useHostDisputesUIStore` (Zustand, keyed by viewer).
 * List rows are virtualised with TanStack Virtual; the detail is the kit
 * `Dialog`, which traps focus and returns it to the row on close.
 */

import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "solito/navigation";
import { useVirtualizer } from "@tanstack/react-virtual";
import { AlertTriangle, Clock, ShieldAlert, X } from "lucide-react";
import { Dialog } from "@dvnt/ui";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { hostDisputesApi } from "@dvnt/app/lib/api/payments";
import type { Dispute } from "@dvnt/app/lib/types/payments";
import {
  DISPUTE_COPY,
  DISPUTE_TONE_COLORS,
  actionSummary,
  disputeEvidenceChecklist,
  disputeListState,
  disputeReasonLabel,
  disputeStatusView,
  formatDisputeAmount,
  formatDisputeDate,
  formatResponseDeadline,
  needsResponse,
} from "@dvnt/app/lib/payments/organizer-disputes";
import { useHostDisputesUIStore } from "./host-disputes-ui-store";

const ROW_HEIGHT = 140;

function StatusBadge({ dispute }: { dispute: Dispute }) {
  const view = disputeStatusView(dispute);
  const colors = DISPUTE_TONE_COLORS[view.tone];
  return (
    <span
      style={{ backgroundColor: colors.bg, color: colors.text }}
      className="shrink-0 rounded-md px-2 py-1 text-xs font-semibold"
    >
      {view.label}
    </span>
  );
}

function DeadlineCallout({ dispute }: { dispute: Dispute }) {
  const deadline = formatResponseDeadline(dispute.evidenceDueBy);
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-500/10 px-3 py-2">
      <AlertTriangle size={14} color="#F87171" aria-hidden="true" />
      <span className="flex-1 text-xs font-semibold text-red-300">
        {deadline ? `Respond by ${deadline}` : DISPUTE_COPY.noDeadline}
      </span>
    </span>
  );
}

function DisputeRow({ dispute, onPress }: { dispute: Dispute; onPress: () => void }) {
  const opened = formatDisputeDate(dispute.createdAt);
  const subject = dispute.eventTitle || (dispute.orderId ? `Order ${dispute.orderId}` : "Charge on your Stripe account");
  return (
    <button
      type="button"
      onClick={onPress}
      aria-haspopup="dialog"
      className="block w-full rounded-xl border border-white/10 bg-white/4 p-4 text-left hover:bg-white/6 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
    >
      <span className="flex items-start justify-between gap-3">
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold text-white">{formatDisputeAmount(dispute)}</span>
          <span className="mt-0.5 block truncate text-sm text-white/70">{subject}</span>
        </span>
        <StatusBadge dispute={dispute} />
      </span>
      {needsResponse(dispute) ? <DeadlineCallout dispute={dispute} /> : null}
      <span className="mt-2 flex items-center gap-2 border-t border-white/10 pt-2 text-xs text-white/65">
        <Clock size={12} aria-hidden="true" />
        {opened ? `Opened ${opened}` : "Opened date unavailable"}
      </span>
    </button>
  );
}

export function HostDisputesScreen() {
  const viewer = useAuthStore((s) => (s.authStatus === "authenticated" ? s.user?.id : null));
  const authStatus = useAuthStore((s) => s.authStatus);
  if (!viewer) {
    return (
      <main className="min-h-[100dvh] bg-[#06070d] p-6 text-sm text-white/80">
        {authStatus === "loading" ? "Loading disputes…" : "Sign in to review disputes."}
      </main>
    );
  }
  return <DisputeWorkspace viewer={String(viewer)} />;
}

function DisputeWorkspace({ viewer }: { viewer: string }) {
  const router = useRouter();
  const ownerId = useHostDisputesUIStore((s) => s.ownerId);
  const result = useHostDisputesUIStore((s) => s.result);
  const failed = useHostDisputesUIStore((s) => s.failed);
  const reloadToken = useHostDisputesUIStore((s) => s.reloadToken);
  const selectedId = useHostDisputesUIStore((s) => s.selectedId);
  const begin = useHostDisputesUIStore((s) => s.begin);
  const resolve = useHostDisputesUIStore((s) => s.resolve);
  const fail = useHostDisputesUIStore((s) => s.fail);
  const retry = useHostDisputesUIStore((s) => s.retry);
  const openDispute = useHostDisputesUIStore((s) => s.open);
  const closeDispute = useHostDisputesUIStore((s) => s.close);
  const loadingMore = useHostDisputesUIStore((s) => s.loadingMore);
  const moreFailed = useHostDisputesUIStore((s) => s.moreFailed);
  const beginMore = useHostDisputesUIStore((s) => s.beginMore);
  const appendPage = useHostDisputesUIStore((s) => s.appendPage);
  const failMore = useHostDisputesUIStore((s) => s.failMore);

  async function loadMore() {
    const cursor = beginMore(viewer);
    if (!cursor) return;
    try {
      appendPage(viewer, cursor, await hostDisputesApi.list(cursor, { strict: true }));
    } catch {
      failMore(viewer);
    }
  }

  useEffect(() => {
    let current = true;
    begin(viewer);
    hostDisputesApi
      .list(undefined, { strict: true })
      .then((data) => { if (current) resolve(viewer, data); })
      .catch(() => { if (current) fail(viewer); });
    return () => {
      current = false;
      closeDispute();
    };
  }, [viewer, reloadToken, begin, resolve, fail, closeDispute]);

  const state = useMemo(
    () => disputeListState({ result: ownerId === viewer ? result : null, failed: ownerId === viewer && failed }),
    [ownerId, viewer, result, failed],
  );
  const disputes = state.kind === "list" ? state.disputes : [];
  const selected = selectedId ? disputes.find((d) => d.id === selectedId) ?? null : null;
  const selectedOrder = selected?.orderId ? String(selected.orderId) : null;

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: disputes.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 8,
  });

  const banner = state.kind === "error" ? DISPUTE_COPY.loadFailed
    : (state.kind === "list" || state.kind === "empty") && state.incomplete ? DISPUTE_COPY.incomplete
    : null;

  return (
    <div className="min-h-[100dvh] bg-[#06070d] text-white">
      <div
        className="sticky top-0 z-20 flex items-center justify-between border-b border-white/8 bg-[#06070d]/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <span className="w-11" />
        <h1 className="text-[17px] font-semibold">Disputes</h1>
        <button
          type="button"
          onClick={() => router.back()}
          aria-label="Close"
          className="flex h-11 w-11 items-center justify-center rounded-xl bg-white/8 focus-visible:outline-2 focus-visible:outline-cyan-300 active:scale-95"
        >
          <X size={18} color="#fff" aria-hidden="true" />
        </button>
      </div>

      <main aria-busy={state.kind === "loading"} className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6">
        <header className="mb-4 border-b border-white/10 pb-4">
          <h2 className="text-xl font-semibold">Dispute queue</h2>
          <p className="mt-1 text-sm text-white/75">
            {state.kind === "list" ? actionSummary(state.actionCount) : "Buyer disputes on your ticket sales, with what to send and when."}
          </p>
        </header>

        {banner ? (
          <div role={state.kind === "error" ? "alert" : "status"} className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300/25 bg-amber-300/5 px-4 py-3">
            <p className="text-sm text-white/85">{banner}</p>
            <button
              type="button"
              onClick={retry}
              className="min-h-11 rounded-lg px-2 text-sm font-semibold text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-200"
            >
              Try again
            </button>
          </div>
        ) : null}

        {state.kind === "loading" ? (
          <div role="status" className="flex flex-col gap-3">
            <span className="sr-only">Loading disputes…</span>
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} aria-hidden="true" className="h-[120px] rounded-2xl border border-white/8 bg-white/4 motion-safe:animate-pulse" />
            ))}
          </div>
        ) : state.kind === "empty" ? (
          <div className="flex flex-col items-center justify-center px-8 py-20 text-center">
            <ShieldAlert size={48} color="rgba(255,255,255,0.25)" aria-hidden="true" />
            <p className="mt-4 text-lg font-semibold text-white">
              {state.verified ? DISPUTE_COPY.emptyVerifiedTitle : DISPUTE_COPY.emptyUnverifiedTitle}
            </p>
            <p className="mt-1 max-w-sm text-sm text-white/70">
              {state.verified ? DISPUTE_COPY.emptyVerifiedBody : DISPUTE_COPY.emptyUnverifiedBody}
            </p>
          </div>
        ) : state.kind === "list" ? (
          <div ref={parentRef} className="overflow-y-auto" style={{ maxHeight: "calc(100dvh - 220px)" }}>
            <ul aria-label="Disputes" className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const dispute = disputes[item.index];
                if (!dispute) return null;
                return (
                  <li
                    key={dispute.id}
                    data-index={item.index}
                    ref={virtualizer.measureElement}
                    style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${item.start}px)`, paddingBottom: 12 }}
                  >
                    <DisputeRow dispute={dispute} onPress={() => openDispute(dispute.id)} />
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}

        {(state.kind === "list" || state.kind === "empty") && state.hasMore ? (
          <div className="mt-4 flex flex-col items-center gap-2 text-center">
            <p role={moreFailed ? "alert" : undefined} className="text-sm text-white/75">
              {moreFailed ? DISPUTE_COPY.loadMoreFailed : DISPUTE_COPY.moreToLoad}
            </p>
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              aria-busy={loadingMore}
              className="min-h-11 rounded-xl border border-white/15 px-5 text-sm font-semibold text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-60"
            >
              {loadingMore ? DISPUTE_COPY.loadingMore : DISPUTE_COPY.loadMore}
            </button>
          </div>
        ) : null}
      </main>

      <Dialog
        open={!!selected}
        onClose={closeDispute}
        title="Dispute details"
        footer={
          <>
            <button
              type="button"
              onClick={closeDispute}
              className="min-h-11 flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white focus-visible:outline-2 focus-visible:outline-cyan-300 active:bg-white/5"
            >
              Close
            </button>
            {selectedOrder ? (
              <button
                type="button"
                onClick={() => { closeDispute(); router.push(`/settings/order/${encodeURIComponent(selectedOrder)}`); }}
                className="min-h-11 flex-1 rounded-xl bg-cyan-300 py-3 font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200"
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
              <span className="text-lg font-bold text-white">{formatDisputeAmount(selected)}</span>
              <StatusBadge dispute={selected} />
            </div>
            <p className="text-sm text-white/80">{disputeReasonLabel(selected)}</p>
            {selected.providerVerified !== true ? (
              <p className="text-sm text-white/75">{DISPUTE_COPY.unverifiedDetail}</p>
            ) : null}
            {needsResponse(selected) ? (
              <>
                <DeadlineCallout dispute={selected} />
                <div>
                  <p className="text-sm font-semibold text-white">What to gather</p>
                  <ul className="mt-1 list-disc pl-5 text-sm text-white/80">
                    {disputeEvidenceChecklist(selected).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                  <p className="mt-2 text-sm text-white/75">{DISPUTE_COPY.submitInStripe}</p>
                </div>
              </>
            ) : null}
            <div className="flex flex-col gap-1 border-t border-white/10 pt-3 text-xs text-white/70">
              <span>{formatDisputeDate(selected.createdAt) ? `Opened ${formatDisputeDate(selected.createdAt)}` : "Opened date unavailable"}</span>
              {selected.eventTitle ? <span>Event: {selected.eventTitle}</span> : null}
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export default HostDisputesScreen;
