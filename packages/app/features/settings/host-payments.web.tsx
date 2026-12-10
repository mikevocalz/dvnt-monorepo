"use client";

/**
 * Host / Organizer Payments Hub — web (port of native
 * `app/settings/host-payments.tsx`). Organizer earnings dashboard.
 *
 * Law 1 (data is sacred): wires the EXACT native data flow — Zustand
 * `usePaymentsStore` (host-payouts + connect slices) hydrated from
 * `hostPayoutsApi.getSummary()` + `connectApi.getStatus()` in an effect,
 * mirroring native `loadData`. Stripe Connect onboarding uses the same
 * `connectApi.getOnboardingLink()` mutation (no @stripe/stripe-react-native);
 * the returned URL is opened via `window.location.assign`.
 * Money formatted via `formatCents` from the fee-calculator.
 *
 * Law 3 (web): raw semantic HTML + Tailwind only (NativeWind interop off) —
 * no <View>/<Text>. Sticky header + close X like legal-page.web.tsx; financial
 * cards like payments.web.tsx. The balance "chart" is a simple CSS stat row
 * (no native chart lib). Navigation via solito `useRouter`; rows push the same
 * sub-routes native pushes (host-payouts / host-transactions / host-disputes /
 * host-bank-verification / host-branding). bg #06070d, accent cyan #3FDCFF,
 * content max-w-2xl. No list of N items here, so no TanStack Virtual needed.
 */

import { useEffect, useRef, useState } from "react";
import { useRouter } from "solito/navigation";
import {
  X,
  DollarSign,
  Banknote,
  BarChart3,
  AlertTriangle,
  Settings,
  Palette,
  ChevronRight,
  AlertCircle,
  ExternalLink,
  ShieldAlert,
  CreditCard,
  Shield,
} from "lucide-react";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { usePaymentsStore } from "@dvnt/app/lib/stores/payments-store";
import type { ConnectAccount, PayoutSummary } from "@dvnt/app/lib/types/payments";
import { hostPayoutsApi, connectApi } from "@dvnt/app/lib/api/payments";
import { ORGANIZER_PAYOUT_GUIDANCE, ORGANIZER_TICKET_FEES_HINT } from "@dvnt/app/lib/payments/organizer-payout-copy";

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-2 mt-6 text-sm font-semibold text-white/80">
      {children}
    </p>
  );
}

function NavRow({
  icon,
  iconColor,
  label,
  subtitle,
  onClick,
}: {
  icon: React.ReactNode;
  iconColor: string;
  label: string;
  subtitle: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 border-b border-white/8 px-1 py-3 text-left last:border-0 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-cyan-300"
    >
      <span
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl"
        style={{ backgroundColor: `${iconColor}22` }}
      >
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold text-white">
          {label}
        </span>
        <span className="mt-0.5 block text-xs text-white/60">
          {subtitle}
        </span>
      </span>
      <ChevronRight size={18} className="shrink-0 text-white/40" />
    </button>
  );
}

type FinanceSnapshot = { account: ConnectAccount; payoutSummary: PayoutSummary | null };

function money(value: number, verified: boolean) {
  return verified && Number.isSafeInteger(value)
    ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value / 100)
    : "Not available";
}

function releaseDate(value?: string | null) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "numeric", timeZoneName: "short" }).format(date)
    : null;
}

export function HostPaymentsScreen() {
  const viewer = useAuthStore((s) => s.authStatus === "authenticated" ? s.user?.id : null);
  const authStatus = useAuthStore((s) => s.authStatus);
  if (!viewer) return <main className="p-6 text-sm text-white/80">{authStatus === "loading"
    ? "Loading Finance…" : "Sign in to view your business payouts."}</main>;
  // Mount a new workspace on account change so no prior owner's financial data can flash.
  return <FinanceWorkspace key={viewer} />;
}

function FinanceWorkspace() {
  const router = useRouter();
  const [snapshot, setSnapshot] = useState<FinanceSnapshot | null>(null);
  const [isLoading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);
  const onboardingLoading = usePaymentsStore(s => s.onboardingLoading);
  const setOnboardingLoading = usePaymentsStore(s => s.setOnboardingLoading);
  const [onboardingError, setOnboardingError] = useState(false);
  const alive = useRef(false);

  useEffect(() => {
    alive.current = true;
    let current = true;
    (async () => {
      setLoading(true);
      setLoadError(false);
      try {
        const account = await connectApi.getStatus({ strict: true });
        const payoutSummary = account.status === "active"
          ? await hostPayoutsApi.getSummary({ strict: true }).catch(() => null)
          : null;
        if (current) setSnapshot({ account, payoutSummary });
      } catch {
        if (current) {
          setSnapshot(null);
          setLoadError(true);
        }
      } finally {
        if (current) setLoading(false);
      }
    })();
    return () => { current = false; alive.current = false; };
  }, [reload]);

  async function startOnboarding() {
    setOnboardingLoading(true);
    setOnboardingError(false);
    try {
      const { url } = await connectApi.getOnboardingLink();
      if (!alive.current) return;
      if (!url) throw new Error("missing Stripe link");
      window.location.assign(url);
    } catch {
      if (alive.current) setOnboardingError(true);
    } finally {
      setOnboardingLoading(false);
    }
  }

  const connectAccount = snapshot?.account;
  const payoutSummary = snapshot?.payoutSummary;
  const displayRelease = releaseDate(payoutSummary?.nextReleaseAt);
  const accountStatus = connectAccount?.status ?? "not_started";
  const isActive = accountStatus === "active";
  const isRestricted = accountStatus === "restricted";
  const isIncomplete = accountStatus === "onboarding_incomplete";
  const isNotStarted = accountStatus === "not_started";

  return (
    <div className="min-h-[100dvh] bg-[#06070d] text-white">
      {/* Header */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 border-b border-white/8 bg-[#06070d]/85 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <span className="w-9" />
        <h1 className="text-[17px] font-semibold">Finance</h1>
        <button
          onClick={() => router.back()}
          aria-label="Close"
          className="w-9 h-9 rounded-xl bg-white/8 flex items-center justify-center active:scale-95"
        >
          <X size={18} color="#fff" />
        </button>
      </div>

      {loadError ? (
        <main className="mx-auto w-full max-w-2xl px-4 py-10">
          <p role="alert" className="text-sm text-white/80">Couldn’t check your Stripe account. Try again before changing your setup.</p>
          <button type="button" onClick={() => { setLoading(true); setLoadError(false); setReload(n => n + 1); }} className="mt-4 min-h-11 rounded-xl bg-cyan-300 px-4 font-semibold text-black focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-200">Try again</button>
        </main>
      ) : isLoading && !connectAccount ? (
        <main role="status" aria-busy="true" className="mx-auto w-full max-w-2xl px-4 py-8">
          <p className="text-sm text-white/75">Loading Finance…</p>
          <div aria-hidden="true" className="mt-4 h-40 rounded-2xl border border-white/10 bg-white/4 motion-safe:animate-pulse" />
        </main>
      ) : (
        <main className="mx-auto w-full max-w-3xl px-4 pb-12 sm:px-6">
          {onboardingError ? <p role="alert" className="mt-4 text-sm text-red-300">Couldn’t open Stripe. Try the setup button again.</p> : null}
          {/* ── Not Started: Full onboarding CTA ── */}
          {isNotStarted ? (
            <div className="mt-4 overflow-hidden rounded-2xl border border-white/10 bg-white/4">
              <div className="bg-[#8A40CF]/5 px-5 pt-5 pb-4">
                <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#8A40CF]/10">
                  <CreditCard size={28} color="#8A40CF" />
                </div>
                <p className="text-xl font-bold text-white">
                  Start Receiving Payouts
                </p>
                <p className="mt-1.5 text-sm leading-5 text-white/60">
                  Connect your bank account through Stripe to receive ticket
                  revenue from your events. Setup takes about 5 minutes.
                </p>
              </div>
              <div className="flex flex-col gap-3 px-5 pt-4 pb-5">
                <div className="flex items-center gap-2.5">
                  <DollarSign size={14} color="#22C55E" />
                  <span className="text-xs text-white/60">
                    {ORGANIZER_TICKET_FEES_HINT}
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Shield size={14} color="#3B82F6" />
                  <span className="text-xs text-white/60">
                    Banking info secured by Stripe — never on our servers
                  </span>
                </div>
                <div className="flex items-center gap-2.5">
                  <Banknote size={14} color="#8A40CF" />
                  <span className="text-xs text-white/60">
                    {ORGANIZER_PAYOUT_GUIDANCE}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={startOnboarding}
                  disabled={onboardingLoading}
                  className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#3FDCFF] py-3.5 active:opacity-80 disabled:opacity-60"
                >
                  {onboardingLoading ? (
                    <span className="inline-block h-5 w-5 rounded-full border-2 border-black/30 border-t-black animate-spin" />
                  ) : (
                    <>
                      <ExternalLink size={16} color="#000" />
                      <span className="text-[15px] font-bold text-black">
                        Connect with Stripe
                      </span>
                    </>
                  )}
                </button>
              </div>
            </div>
          ) : null}

          {/* ── Incomplete Onboarding Banner ── */}
          {isIncomplete ? (
            <button
              type="button"
              onClick={startOnboarding}
              disabled={onboardingLoading}
              className="mt-4 block w-full rounded-2xl border border-orange-500/20 bg-orange-500/8 p-4 text-left active:opacity-80 disabled:opacity-60"
            >
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-orange-500/10">
                  <AlertCircle size={20} color="#F97316" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold text-white">
                    Complete Your Setup
                  </span>
                  <span className="mt-0.5 block text-xs leading-4 text-white/60">
                    Your Stripe account needs more information before you can
                    receive payouts. Tap to continue where you left off.
                  </span>
                  <span className="mt-2.5 flex items-center gap-1.5">
                    <ExternalLink size={13} color="#F97316" />
                    <span className="text-xs font-semibold text-orange-400">
                      Continue Setup
                    </span>
                  </span>
                </span>
              </div>
            </button>
          ) : null}

          {/* ── Restricted Account Banner ── */}
          {isRestricted ? (
            <button
              type="button"
              onClick={startOnboarding}
              disabled={onboardingLoading}
              className="mt-4 block w-full rounded-2xl border border-red-500/20 bg-red-500/8 p-4 text-left active:opacity-80 disabled:opacity-60"
            >
              <div className="flex items-start gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-red-500/10">
                  <ShieldAlert size={20} color="#EF4444" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold text-white">
                    Verification Required
                  </span>
                  <span className="mt-0.5 block text-xs leading-4 text-white/60">
                    Stripe requires additional verification. Payouts are paused
                    until you provide the required information.
                  </span>
                  {connectAccount?.pendingVerification &&
                  connectAccount.pendingVerification.length > 0 ? (
                    <span className="mt-1.5 block text-[10px] text-red-400/70">
                      {connectAccount.pendingVerification.length} item
                      {connectAccount.pendingVerification.length > 1
                        ? "s"
                        : ""}{" "}
                      need attention
                    </span>
                  ) : null}
                  <span className="mt-2.5 flex items-center gap-1.5">
                    <ExternalLink size={13} color="#EF4444" />
                    <span className="text-xs font-semibold text-red-500">
                      Update Verification
                    </span>
                  </span>
                </span>
              </div>
            </button>
          ) : null}

          {isActive ? (
            <section aria-labelledby="payout-overview" className="mt-6 overflow-hidden rounded-2xl border border-white/12 bg-[#101720]">
              <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-3 border-b border-white/10 px-5 py-5 sm:px-6">
                <div>
                  <h2 id="payout-overview" className="text-xl font-semibold leading-tight">Payout overview</h2>
                  <p className="mt-1 text-sm text-white/70">Your connected business Stripe account</p>
                </div>
                <button type="button" onClick={() => router.push("/settings/host-bank-verification")}
                  className="min-h-11 rounded-lg px-2 text-left text-sm font-semibold text-cyan-300 hover:bg-white/5 focus-visible:outline-2 focus-visible:outline-cyan-200">
                  Verify destination
                </button>
              </div>
              <dl className="divide-y divide-white/10 px-5 text-sm sm:px-6">
                <div className="flex justify-between gap-3 py-3">
                  <dt className="text-white/75">Available in Stripe</dt>
                  <dd className="text-right font-semibold tabular-nums">{money(payoutSummary?.availableBalanceCents ?? NaN, payoutSummary?.balanceVerified === true)}</dd>
                </div>
                <div className="flex justify-between gap-3 py-3">
                  <dt className="text-white/75">Still processing</dt>
                  <dd className="text-right font-semibold tabular-nums">{money(payoutSummary?.pendingBalanceCents ?? NaN, payoutSummary?.balanceVerified === true)}</dd>
                </div>
                <div className="flex justify-between gap-3 py-3">
                  <dt className="text-white/75">Next payout on record</dt>
                  <dd className="min-w-0 text-right font-semibold tabular-nums">{displayRelease && Number.isSafeInteger(payoutSummary?.nextRecordedNetCents)
                    ? money(payoutSummary?.nextRecordedNetCents ?? NaN, true) : "Not confirmed"}</dd>
                </div>
                <div className="flex justify-between gap-3 py-3">
                  <dt className="text-white/75">Scheduled DVNT release</dt>
                  <dd className="min-w-0 text-right font-semibold">{displayRelease ?? "No confirmed date"}</dd>
                </div>
                <div className="flex justify-between gap-3 py-3">
                  <dt className="text-white/75">Bank arrival</dt>
                  <dd className="text-right text-white/90">Check Stripe</dd>
                </div>
              </dl>
              {payoutSummary?.balanceVerified !== true ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/10 px-5 py-3 sm:px-6">
                  <p className="text-sm text-white/75">Couldn’t verify the Stripe balance.</p>
                  <button type="button" disabled={isLoading} onClick={() => setReload(n => n + 1)}
                    className="min-h-11 rounded-lg px-2 text-sm font-semibold text-cyan-300 focus-visible:outline-2 focus-visible:outline-cyan-200 disabled:opacity-60">
                    {isLoading ? "Checking…" : "Check again"}
                  </button>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* ── Navigation: Financial ── */}
          <SectionLabel>Payouts and orders</SectionLabel>
          <div className="rounded-2xl border border-white/10 bg-white/4 px-4">
            <NavRow
              icon={<Banknote size={20} color="#22C55E" />}
              iconColor="#22C55E"
              label="Payout History"
              subtitle="Review DVNT payout records and net amounts"
              onClick={() => router.push("/settings/host-payouts")}
            />
            <NavRow
              icon={<BarChart3 size={20} color="#3B82F6" />}
              iconColor="#3B82F6"
              label="Transactions"
              subtitle="Full ledger: fees, refunds, adjustments"
              onClick={() => router.push("/settings/host-transactions")}
            />
            <NavRow
              icon={<AlertTriangle size={20} color="#F97316" />}
              iconColor="#F97316"
              label="Disputes"
              subtitle="See which orders need a response and when"
              onClick={() => router.push("/settings/host-disputes")}
            />
          </div>

          {/* ── Navigation: Settings ── */}
          <SectionLabel>Settings</SectionLabel>
          <div className="rounded-2xl border border-white/10 bg-white/4 px-4">
            <NavRow
              icon={<Settings size={20} color="#6B7280" />}
              iconColor="#6B7280"
              label="Bank & Verification"
              subtitle="Payout account, identity, and requirements"
              onClick={() => router.push("/settings/host-bank-verification")}
            />
            <NavRow
              icon={<Palette size={20} color="#8A40CF" />}
              iconColor="#8A40CF"
              label="Receipt Branding"
              subtitle="Logo and branding for receipts & invoices"
              onClick={() => router.push("/settings/host-branding")}
            />
          </div>
        </main>
      )}
    </div>
  );
}

export default HostPaymentsScreen;
