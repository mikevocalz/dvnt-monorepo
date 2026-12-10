"use client";

/**
 * Event Promoters — web (WS-4 promoter economy). Owner/admin surface.
 *
 * Law 1 (data is sacred): identical data flow to the native screen —
 * `promotersApi.list(eventId)` via TanStack Query keyed
 * `["event-promoters", eventId, viewerId]`; add / update / remove mutations
 * through the same `manage-promoters` edge fn wrappers. Money comes
 * straight off the ledger (integer cents) — display-format only, no
 * client re-math. Distinct from boosts (promote-event-sheet /
 * promotions.ts) everywhere: promoter, never promotion.
 *
 * Law 3: raw semantic HTML + Tailwind (NativeWind interop off). Sticky
 * header "Promoters". Content max-w-2xl, bg #06070d, promoter accent
 * violet #8A40CF. Rounded squares, never circles. List = TanStack
 * Virtual (roster can exceed 50). Local UI state in a tiny Zustand
 * store — never useState. Kit Dialog powers add/edit/remove. Tracked
 * link: https://dvntapp.live/public/events/{id}?ref=CODE (?promo= is
 * taken by promo codes). Rev share is entered as a percent, stored as
 * bps; past orders keep their locked bps.
 */

import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { useEffect, useMemo, useRef } from "react";
import { create } from "zustand";
import { useParams, useRouter } from "solito/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  ArrowLeft,
  Link2,
  Megaphone,
  MessageSquare,
  Pause,
  Pencil,
  Play,
  Share2,
  UserPlus,
  X,
} from "lucide-react";
import {
  promotersApi,
  promoterShareLink,
  type EventPromoter,
} from "@dvnt/app/lib/api/promoters";
import { formatCents } from "@dvnt/app/lib/stripe/fee-calculator";
import { useEvent } from "@dvnt/app/lib/hooks/use-events";
import { shareUrls } from "@dvnt/app/lib/deep-linking/share-link";
import { shareMessage } from "@dvnt/app/lib/sharing";
import {
  buildPromoterShareMessage,
  promoterSmsHref,
} from "@dvnt/app/lib/events/promoter-share";
import {
  normalizePromoterCodeInput,
  promoterAddedDescription,
  promoterCodeFieldError,
  promoterInviteEmailFieldError,
} from "@dvnt/app/lib/events/promoter-code";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { toast } from "@dvnt/app/lib/toast";
import { UserPicker } from "./ui/user-picker.web";
import { Dialog } from "@dvnt/ui";

const ACCENT = palette.violet; // promoter violet — cyan is staff, purple tag is promo codes

function bpsLabel(bps: number): string {
  const pct = bps / 100;
  return `${Number.isInteger(pct) ? pct : pct.toFixed(2)}%`;
}

/** Percent input string → integer bps (0–10000) or null when invalid. */
function parsePercentToBps(raw: string): number | null {
  const pct = Number(raw.trim());
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return Math.round(pct * 100);
}

// --- Local UI state (Zustand, never useState) -----------------------------
interface PromotersUIState {
  addOpen: boolean;
  pickerQuery: string;
  selectedUser: { id: string; username: string; name: string; avatar: string } | null;
  /** No member selected: add by name, optionally with an invite address. */
  nameInput: string;
  /** Sent once with the invite, never stored. */
  emailInput: string;
  emailError: string | null;
  customerDiscountInput: string;
  promoterCommissionInput: string;
  codeInput: string;
  /** Server refusal about the code (409 duplicate, 400 format), shown inline. */
  codeError: string | null;
  editTarget: EventPromoter | null;
  editCustomerDiscountInput: string;
  editPromoterCommissionInput: string;
  removeTarget: EventPromoter | null;
  openAdd: () => void;
  closeAdd: () => void;
  setPickerQuery: (v: string) => void;
  setSelectedUser: (u: PromotersUIState["selectedUser"]) => void;
  setNameInput: (v: string) => void;
  setEmailInput: (v: string) => void;
  setEmailError: (v: string | null) => void;
  setCustomerDiscountInput: (v: string) => void;
  setPromoterCommissionInput: (v: string) => void;
  setCodeInput: (v: string) => void;
  setCodeError: (v: string | null) => void;
  setEditTarget: (p: EventPromoter | null) => void;
  setEditCustomerDiscountInput: (v: string) => void;
  setEditPromoterCommissionInput: (v: string) => void;
  setRemoveTarget: (p: EventPromoter | null) => void;
  resetAdd: () => void;
}

const usePromotersUIStore = create<PromotersUIState>((set) => ({
  addOpen: false,
  pickerQuery: "",
  selectedUser: null,
  nameInput: "",
  emailInput: "",
  emailError: null,
  customerDiscountInput: "10",
  promoterCommissionInput: "10",
  codeInput: "",
  codeError: null,
  editTarget: null,
  editCustomerDiscountInput: "",
  editPromoterCommissionInput: "",
  removeTarget: null,
  openAdd: () => set({ addOpen: true }),
  closeAdd: () => set({ addOpen: false }),
  setPickerQuery: (v) => set({ pickerQuery: v }),
  setSelectedUser: (u) => set({ selectedUser: u }),
  setNameInput: (v) => set({ nameInput: v }),
  setEmailInput: (v) => set({ emailInput: v, emailError: null }),
  setEmailError: (v) => set({ emailError: v }),
  setCustomerDiscountInput: (v) => set({ customerDiscountInput: v }),
  setPromoterCommissionInput: (v) => set({ promoterCommissionInput: v }),
  // Case is kept as typed; the server matches codes case-insensitively.
  setCodeInput: (v) => set({ codeInput: normalizePromoterCodeInput(v), codeError: null }),
  setCodeError: (v) => set({ codeError: v }),
  setEditTarget: (p) =>
    set({
      editTarget: p,
      editCustomerDiscountInput: p ? String(p.customerDiscountBps / 100) : "",
      editPromoterCommissionInput: p ? String(p.promoterCommissionBps / 100) : "",
    }),
  setEditCustomerDiscountInput: (v) => set({ editCustomerDiscountInput: v }),
  setEditPromoterCommissionInput: (v) =>
    set({ editPromoterCommissionInput: v }),
  setRemoveTarget: (p) => set({ removeTarget: p }),
  resetAdd: () =>
    set({
      addOpen: false,
      pickerQuery: "",
      selectedUser: null,
      nameInput: "",
      emailInput: "",
      emailError: null,
      customerDiscountInput: "10",
      promoterCommissionInput: "10",
      codeInput: "",
      codeError: null,
    }),
}));

function PromoterRow({
  promoter,
  canManage,
  onCopyLink,
  onShare,
  smsHref,
  onEdit,
  onTogglePause,
  onRemove,
}: {
  promoter: EventPromoter;
  canManage: boolean;
  onCopyLink: () => void;
  onShare: () => void;
  smsHref: string;
  onEdit: () => void;
  onTogglePause: () => void;
  onRemove: () => void;
}) {
  const name = promoter.displayName;
  const handle = promoter.username ? `@${promoter.username}` : "External";
  const paused = promoter.status === "paused";

  return (
    <div
      className="mb-3 rounded-2xl border border-white/8 bg-white/4 p-4"
      style={paused ? { opacity: 0.6 } : undefined}
    >
      <div className="flex items-center gap-3">
        {/* Avatar — rounded square, never a circle. Initial only. */}
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10 text-[17px] font-semibold text-white"
          aria-hidden
        >
          {name.slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold text-white">{name}</p>
          <p className="truncate text-sm text-white/45">{handle}</p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            className="inline-flex items-center gap-1.5 rounded-lg border px-2 py-1 font-mono text-[11px] font-semibold tracking-wide"
            style={{ borderColor: ACCENT, color: semantic.accent }}
          >
            <Megaphone size={11} color={semantic.accent} />
            {promoter.code}
          </span>
          <span className="font-mono text-[11px] text-white/50">
            {bpsLabel(promoter.customerDiscountBps)} off · {bpsLabel(promoter.promoterCommissionBps)} commission
            {paused ? " · PAUSED" : ""}
          </span>
        </div>
      </div>

      {/* Ledger-backed stats — display formatting only. */}
      <div className="mt-3 flex items-center gap-4 border-t border-white/6 pt-3">
        <p className="flex-1 text-xs text-white/55">
          <span className="font-mono font-semibold text-white">
            {promoter.attributedOrders}
          </span>{" "}
          orders
          <span className="mx-1.5 text-white/25">·</span>
          <span className="font-mono font-semibold text-white">
            {formatCents(promoter.grossCents)}
          </span>{" "}
          gross
          <span className="mx-1.5 text-white/25">·</span>
          <span
            className="font-mono font-semibold"
            style={{ color: promoter.earnedCents >= 0 ? semantic.success : semantic.danger }}
          >
            {formatCents(promoter.earnedCents)}
          </span>{" "}
          earned
        </p>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onCopyLink}
            aria-label={`Copy ${name}'s tracked link`}
            title="Copy tracked link"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
          >
            <Link2 size={14} color={semantic.info} />
          </button>
          <button
            type="button"
            onClick={onShare}
            aria-label={`Share ${name}'s code`}
            title="Share code"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
          >
            <Share2 size={14} color={semantic.accent} />
          </button>
          <a
            href={smsHref}
            aria-label={`Text ${name}'s code`}
            title="Text code"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
          >
            <MessageSquare size={14} color="rgba(255,255,255,0.7)" />
          </a>
          {canManage ? (
            <>
              <button
                type="button"
                onClick={onEdit}
                aria-label={`Edit ${name}'s share`}
                title="Edit rev share"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
              >
                <Pencil size={14} color="rgba(255,255,255,0.7)" />
              </button>
              <button
                type="button"
                onClick={onTogglePause}
                aria-label={paused ? `Resume ${name}` : `Pause ${name}`}
                title={paused ? "Resume" : "Pause"}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
              >
                {paused ? (
                  <Play size={14} color={semantic.success} />
                ) : (
                  <Pause size={14} color="#f59e0b" />
                )}
              </button>
              <button
                type="button"
                onClick={onRemove}
                aria-label={`Remove ${name}`}
                title="Remove"
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/6 active:bg-white/10"
              >
                <X size={14} color="rgba(255,255,255,0.5)" />
              </button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function EventPromotersScreen() {
  const params = useParams();
  const router = useRouter();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rawId = String((params as any)?.id ?? "");
  const eventId = parseInt(rawId || "0", 10);

  const queryClient = useQueryClient();
  const showToast = useUIStore((s) => s.showToast);
  const viewerId = useAuthStore((state) => state.user?.id);
  const authenticated = useAuthStore((state) => state.isAuthenticated);

  const addOpen = usePromotersUIStore((s) => s.addOpen);
  const pickerQuery = usePromotersUIStore((s) => s.pickerQuery);
  const selectedUser = usePromotersUIStore((s) => s.selectedUser);
  const nameInput = usePromotersUIStore((s) => s.nameInput);
  const emailInput = usePromotersUIStore((s) => s.emailInput);
  const emailError = usePromotersUIStore((s) => s.emailError);
  const setNameInput = usePromotersUIStore((s) => s.setNameInput);
  const setEmailInput = usePromotersUIStore((s) => s.setEmailInput);
  const setEmailError = usePromotersUIStore((s) => s.setEmailError);
  const customerDiscountInput = usePromotersUIStore((s) => s.customerDiscountInput);
  const promoterCommissionInput = usePromotersUIStore((s) => s.promoterCommissionInput);
  const codeInput = usePromotersUIStore((s) => s.codeInput);
  const codeError = usePromotersUIStore((s) => s.codeError);
  const setCodeError = usePromotersUIStore((s) => s.setCodeError);
  const editTarget = usePromotersUIStore((s) => s.editTarget);
  const editCustomerDiscountInput = usePromotersUIStore((s) => s.editCustomerDiscountInput);
  const editPromoterCommissionInput = usePromotersUIStore((s) => s.editPromoterCommissionInput);
  const removeTarget = usePromotersUIStore((s) => s.removeTarget);
  const openAdd = usePromotersUIStore((s) => s.openAdd);
  const closeAdd = usePromotersUIStore((s) => s.closeAdd);
  const setPickerQuery = usePromotersUIStore((s) => s.setPickerQuery);
  const setSelectedUser = usePromotersUIStore((s) => s.setSelectedUser);
  const setCustomerDiscountInput = usePromotersUIStore((s) => s.setCustomerDiscountInput);
  const setPromoterCommissionInput = usePromotersUIStore((s) => s.setPromoterCommissionInput);
  const setCodeInput = usePromotersUIStore((s) => s.setCodeInput);
  const setEditTarget = usePromotersUIStore((s) => s.setEditTarget);
  const setEditCustomerDiscountInput = usePromotersUIStore(
    (s) => s.setEditCustomerDiscountInput,
  );
  const setEditPromoterCommissionInput = usePromotersUIStore(
    (s) => s.setEditPromoterCommissionInput,
  );
  const setRemoveTarget = usePromotersUIStore((s) => s.setRemoveTarget);
  const resetAdd = usePromotersUIStore((s) => s.resetAdd);

  const libraryQuery = useQuery({
    queryKey: ["promoter-library", viewerId],
    queryFn: () => promotersApi.library(),
    enabled: authenticated && !!viewerId,
    staleTime: 30_000,
  });

  const promotersQuery = useQuery({
    queryKey: ["event-promoters", eventId, viewerId],
    queryFn: () => promotersApi.list(eventId),
    enabled: authenticated && !!viewerId && Number.isSafeInteger(eventId) && eventId > 0,
    staleTime: 15_000,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ["event-promoters", eventId, viewerId] });

  const assertPermission = async (promoterId?: string) => {
    const before = useAuthStore.getState();
    if (!viewerId || !Number.isSafeInteger(eventId) || eventId <= 0 ||
        !before.isAuthenticated || before.user?.id !== viewerId) {
      throw new Error("Your event access changed. Reopen promoters before trying again.");
    }
    const fresh = await promotersQuery.refetch();
    const current = useAuthStore.getState();
    const role = fresh.data?.callerRole;
    if (!current.isAuthenticated || current.user?.id !== viewerId || !fresh.isSuccess ||
        fresh.fetchStatus === "paused" || (role !== "owner" && role !== "admin") ||
        (promoterId && !fresh.data?.promoters.some((promoter) => promoter.id === promoterId))) {
      throw new Error("Your event access changed. Reopen promoters before trying again.");
    }
  };

  const addMutation = useMutation({
    mutationFn: async (input: {
      username?: string;
      displayName?: string;
      customerDiscountBps: number;
      promoterCommissionBps: number;
      code?: string;
      inviteEmail?: string;
    }) => {
      await assertPermission();
      return promotersApi.add({ eventId, ...input, saveToLibrary: true });
    },
    onSuccess: (promoter) => {
      // Secondary confirmation — the event_promoters row + the
      // notification are the record; the toast is the "done" flash.
      toast.success(`${promoter.displayName} added as promoter`, {
        description: promoterAddedDescription(promoter.code, promoter.inviteEmail),
      });
      resetAdd();
      invalidate();
      queryClient.invalidateQueries({ queryKey: ["promoter-library", viewerId] });
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onError: (err: any) => {
      const fieldError = promoterCodeFieldError(err);
      if (fieldError) {
        setCodeError(fieldError);
        return;
      }
      const emailFieldError = promoterInviteEmailFieldError(err);
      if (emailFieldError) {
        setEmailError(emailFieldError);
        return;
      }
      showToast("error", "Couldn't add promoter", err?.message || "Try again.");
    },
  });

  const updateMutation = useMutation({
    mutationFn: async (input: {
      promoterId: string;
      customerDiscountBps?: number;
      promoterCommissionBps?: number;
      status?: "active" | "paused";
    }) => {
      await assertPermission(input.promoterId);
      return promotersApi.update(input);
    },
    onSuccess: (_data, input) => {
      setEditTarget(null);
      if (
        input.customerDiscountBps !== undefined ||
        input.promoterCommissionBps !== undefined
      ) {
        // The organizer just approved new money terms — say them back so the
        // confirmation is unambiguous (discount off for buyers / commission
        // to the promoter). Locked for future orders; history is untouched.
        toast.success("Promoter terms updated", {
          description:
            `${input.customerDiscountBps !== undefined ? bpsLabel(input.customerDiscountBps) : "—"} buyer discount · ` +
            `${input.promoterCommissionBps !== undefined ? bpsLabel(input.promoterCommissionBps) : "—"} commission. Applies to new orders.`,
        });
      }
      invalidate();
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onError: (err: any) => {
      showToast("error", "Update failed", err?.message || "Try again.");
    },
  });

  const removeMutation = useMutation({
    mutationFn: async (promoterId: string) => {
      await assertPermission(promoterId);
      return promotersApi.remove(promoterId);
    },
    onSuccess: () => {
      showToast("success", "Promoter removed", "Their ledger history is kept.");
      setRemoveTarget(null);
      invalidate();
    },
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onError: (err: any) => {
      showToast("error", "Couldn't remove", err?.message || "Try again.");
    },
  });

  const verified = authenticated && !!viewerId && Number.isSafeInteger(eventId) && eventId > 0 && promotersQuery.isSuccess && promotersQuery.fetchStatus !== "paused";
  const promoters = verified ? promotersQuery.data?.promoters || [] : [];
  const callerRole = verified ? promotersQuery.data?.callerRole || null : null;
  const canManage = callerRole === "owner" || callerRole === "admin";

  useEffect(() => {
    resetAdd();
    setEditTarget(null);
    setRemoveTarget(null);
  }, [viewerId, eventId, authenticated, canManage, resetAdd, setEditTarget, setRemoveTarget]);

  const items = useMemo(() => promoters, [promoters]);

  const parentRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 132,
    overscan: 8,
  });

  const eventQuery = useEvent(eventId > 0 ? String(eventId) : "");
  const shareContentFor = (promoter: EventPromoter) =>
    buildPromoterShareMessage({
      code: promoter.code,
      eventUrl: shareUrls.event(String(eventId)),
      eventTitle: eventQuery.data?.title,
      eventDescription: eventQuery.data?.description,
    });

  // T08: share sheet first; where the browser has none, copy the whole message.
  // The Text button beside it opens the SMS composer with the same text.
  const shareCode = async (promoter: EventPromoter) => {
    const content = shareContentFor(promoter);
    const outcome = await shareMessage(content);
    if (outcome !== "unsupported") return;
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(content.message);
        showToast("success", "Message copied", "Paste it anywhere, or use Text to send it as an SMS.");
        return;
      } catch {
        // fall through
      }
    }
    showToast("error", "Couldn't share", content.message);
  };

  const copyLink = (promoter: EventPromoter) => {
    const link = promoterShareLink(eventId, promoter.code);
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard
        .writeText(link)
        .then(() =>
          showToast("success", "Link copied", `${promoter.code} tracked link.`),
        )
        .catch(() => showToast("error", "Copy failed", link));
    } else {
      showToast("error", "Copy unsupported", link);
    }
  };

  const onAddSubmit = () => {
    const customerDiscountBps = parsePercentToBps(customerDiscountInput);
    const promoterCommissionBps = parsePercentToBps(promoterCommissionInput);
    if (customerDiscountBps == null || promoterCommissionBps == null) {
      toast.error("Enter a percent from 0 to 100.");
      return;
    }
    const code = codeInput.trim() ? { code: codeInput.trim() } : {};
    if (selectedUser) {
      addMutation.mutate({
        username: selectedUser.username,
        customerDiscountBps,
        promoterCommissionBps,
        ...code,
      });
      return;
    }
    const name = nameInput.trim();
    if (!name) {
      toast.error("Pick a member or enter a name");
      return;
    }
    addMutation.mutate({
      displayName: name,
      customerDiscountBps,
      promoterCommissionBps,
      ...code,
      ...(emailInput.trim() ? { inviteEmail: emailInput.trim() } : {}),
    });
  };

  const onEditSubmit = () => {
    if (!editTarget) return;
    const customerDiscountBps = parsePercentToBps(editCustomerDiscountInput);
    const promoterCommissionBps = parsePercentToBps(editPromoterCommissionInput);
    if (customerDiscountBps == null || promoterCommissionBps == null) {
      showToast("error", "Invalid share", "Enter a percent from 0 to 100.");
      return;
    }
    updateMutation.mutate({
      promoterId: editTarget.id,
      customerDiscountBps,
      promoterCommissionBps,
    });
  };

  if (!canManage) return (
    <div className="min-h-[100dvh] bg-ink p-6 text-white">
      <button onClick={() => router.back()}>Back</button>
      <p role="status">{authenticated && promotersQuery.isPending && promotersQuery.fetchStatus !== "paused"
        ? "Checking promoter access…" : promotersQuery.isError || promotersQuery.fetchStatus === "paused"
        ? "Could not verify promoter access. Try again." : "You don't have permission to manage promoters for this event."}</p>
      {(promotersQuery.isError || promotersQuery.fetchStatus === "paused") && <button onClick={() => void promotersQuery.refetch()}>Retry</button>}
    </div>
  );

  return (
    <div className="min-h-[100dvh] bg-ink text-white">
      {/* Sticky header — mirrors staff.web. */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between border-b border-white/8 bg-ink/85 px-4 py-3 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button
          onClick={() => router.back()}
          aria-label="Back"
          className="flex h-9 w-9 items-center justify-center rounded-xl active:scale-95"
        >
          <ArrowLeft size={22} color={semantic.text} />
        </button>
        <h1 className="text-[17px] font-semibold">Promoters</h1>
        {canManage ? (
          <button
            onClick={openAdd}
            aria-label="Add promoter"
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/8 active:scale-95"
          >
            <UserPlus size={20} color={semantic.text} />
          </button>
        ) : (
          <span className="w-9" />
        )}
      </div>

      {promotersQuery.isLoading ? (
        <div className="flex flex-col items-center justify-center py-24">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-violet" />
          <p className="mt-4 text-sm text-white/60">Loading promoters…</p>
        </div>
      ) : promotersQuery.isError ? (
        <main className="mx-auto w-full max-w-2xl px-8 py-24">
          <p className="text-center text-sm text-white/40">
            Couldn&apos;t load promoters. Refresh to retry.
          </p>
        </main>
      ) : items.length === 0 ? (
        <main className="mx-auto flex w-full max-w-2xl flex-col items-center gap-2 px-8 py-24 text-center">
          <Megaphone size={36} color={tokenAlpha(palette.violet, 0.6)} />
          <p className="text-[17px] font-semibold text-white">
            No promoters yet
          </p>
          <p className="max-w-sm text-sm leading-5 text-white/45">
            Give promoters a tracked link and a rev share. Orders they drive
            are attributed automatically and earnings land in their ledger.
          </p>
          {canManage ? (
            <button
              type="button"
              onClick={openAdd}
              className="mt-4 rounded-xl px-5 py-3 text-sm font-semibold text-white"
              style={{ backgroundColor: ACCENT }}
            >
              Add your first promoter
            </button>
          ) : null}
        </main>
      ) : (
        <main className="mx-auto w-full max-w-2xl px-4 py-6">
          <div
            ref={parentRef}
            className="overflow-y-auto"
            style={{ maxHeight: "calc(100dvh - 140px)" }}
          >
            <div
              className="relative w-full"
              style={{ height: virtualizer.getTotalSize() }}
            >
              {virtualizer.getVirtualItems().map((vItem) => {
                const promoter = items[vItem.index];
                if (!promoter) return null;
                return (
                  <div
                    key={promoter.id}
                    data-index={vItem.index}
                    ref={virtualizer.measureElement}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      transform: `translateY(${vItem.start}px)`,
                    }}
                  >
                    <PromoterRow
                      promoter={promoter}
                      canManage={canManage}
                      onCopyLink={() => copyLink(promoter)}
                      onShare={() => void shareCode(promoter)}
                      smsHref={promoterSmsHref(shareContentFor(promoter).message)}
                      onEdit={() => setEditTarget(promoter)}
                      onTogglePause={() =>
                        updateMutation.mutate({
                          promoterId: promoter.id,
                          status:
                            promoter.status === "paused" ? "active" : "paused",
                        })
                      }
                      onRemove={() => setRemoveTarget(promoter)}
                    />
                  </div>
                );
              })}
            </div>
          </div>
        </main>
      )}

      {/* Add — kit Dialog: linked (@username) or external (name-only). */}
      <Dialog
        open={addOpen && canManage}
        onClose={() => {
          if (!addMutation.isPending) closeAdd();
        }}
        title="Add promoter"
        footer={
          <>
            <button
              disabled={addMutation.isPending}
              onClick={closeAdd}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white active:bg-white/5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={addMutation.isPending || (!selectedUser && !nameInput.trim())}
              onClick={onAddSubmit}
              className="flex-1 rounded-xl py-3 font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: ACCENT }}
            >
              {addMutation.isPending ? "Adding…" : "Add promoter"}
            </button>
          </>
        }
      >
        {(libraryQuery.data?.length ?? 0) > 0 ? (
          <div className="mb-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-white/40">
              Saved promoters
            </p>
            <div className="flex gap-2 overflow-x-auto pb-1">
              {libraryQuery.data!.map((saved) => (
                <button
                  key={saved.id}
                  type="button"
                  disabled={addMutation.isPending || !saved.username}
                  onClick={() => {
                    if (!saved.username) return;
                    setSelectedUser({
                      id: saved.promoterAuthId,
                      username: saved.username,
                      name: saved.displayName,
                      avatar: saved.avatarUrl || "",
                    });
                    setCustomerDiscountInput(String(saved.customerDiscountBps / 100));
                    setPromoterCommissionInput(String(saved.promoterCommissionBps / 100));
                    setCodeInput(saved.preferredCode || "");
                  }}
                  className="shrink-0 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-left disabled:opacity-40"
                >
                  <span className="block text-sm font-semibold text-white">
                    {saved.displayName}
                  </span>
                  <span className="block text-[11px] text-white/45">
                    {saved.username ? `@${saved.username}` : "Unavailable"}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : null}

        <UserPicker
          query={pickerQuery}
          onQueryChange={setPickerQuery}
          selected={selectedUser}
          onSelect={(u) => setSelectedUser(u)}
          onClear={() => setSelectedUser(null)}
          placeholder="Search DVNT members…"
          disabled={addMutation.isPending}
        />
        <p className="mt-2 text-[11px] text-white/35">
          They&apos;re added to the event right away and notified — no
          accept step.
        </p>

        {!selectedUser ? (
          <div className="mt-4 border-t border-white/8 pt-4">
            <label className="block">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
                Not on DVNT? Add them by name
              </span>
              <input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Promoter name"
                maxLength={80}
                disabled={addMutation.isPending}
                className="mt-1.5 w-full rounded-xl bg-white/6 px-3 py-2.5 text-[15px] text-white outline-none placeholder:text-white/30 disabled:opacity-50"
              />
            </label>
            <label className="mt-3 block">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
                Email (optional)
              </span>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="name@example.com"
                autoComplete="email"
                maxLength={254}
                disabled={addMutation.isPending}
                aria-invalid={emailError ? true : undefined}
                aria-describedby="promoter-email-hint"
                className={`mt-1.5 w-full rounded-xl bg-white/6 px-3 py-2.5 text-[15px] text-white outline-none placeholder:text-white/30 disabled:opacity-50 ${emailError ? "ring-1 ring-red-500" : ""}`}
              />
              {emailError ? (
                <p id="promoter-email-hint" role="alert" className="mt-1 text-[11px] text-red-400">
                  {emailError}
                </p>
              ) : (
                <p id="promoter-email-hint" className="mt-1 text-[11px] text-white/35">
                  We email their code and dashboard link once. The address isn&apos;t saved.
                </p>
              )}
            </label>
          </div>
        ) : null}

        <label className="mt-4 block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
            Custom promoter code (optional)
          </span>
          <input
            value={codeInput}
            onChange={(e) => setCodeInput(e.target.value)}
            placeholder="MikeVIP"
            disabled={addMutation.isPending}
            aria-invalid={codeError ? true : undefined}
            aria-describedby="promoter-code-hint"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`mt-1.5 w-full rounded-xl bg-white/6 px-3 py-2.5 font-mono text-[15px] text-white outline-none placeholder:text-white/30 disabled:opacity-50 ${codeError ? "ring-1 ring-red-500" : ""}`}
          />
          {codeError ? (
            <p id="promoter-code-hint" role="alert" className="mt-1 text-[11px] text-red-400">
              {codeError}
            </p>
          ) : (
            <p id="promoter-code-hint" className="mt-1 text-[11px] text-white/35">
              Shown as you type it. Buyers can enter it in any case. Leave blank to generate one.
            </p>
          )}
        </label>

        <label className="mt-4 block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
            Customer discount — % off for guests who use this code
          </span>
          <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2">
            <input
              value={customerDiscountInput}
              onChange={(e) => setCustomerDiscountInput(e.target.value)}
              inputMode="decimal"
              placeholder="10"
              disabled={addMutation.isPending}
              className="flex-1 bg-transparent font-mono text-[17px] text-white placeholder:text-white/35 outline-none disabled:opacity-50"
            />
            <span className="font-mono text-[15px] text-white/50">%</span>
          </div>
        </label>

        <label className="mt-4 block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
            Promoter commission — % of eligible ticket sales
          </span>
          <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2">
            <input
              value={promoterCommissionInput}
              onChange={(e) => setPromoterCommissionInput(e.target.value)}
              inputMode="decimal"
              placeholder="10"
              disabled={addMutation.isPending}
              className="flex-1 bg-transparent font-mono text-[17px] text-white placeholder:text-white/35 outline-none disabled:opacity-50"
            />
            <span className="font-mono text-[15px] text-white/50">%</span>
          </div>
        </label>
        <p className="mt-2 text-[11px] leading-4 text-white/35">
          Both values lock per order at purchase time — changing them later
          never re-prices past orders.
        </p>
      </Dialog>

      {/* Edit discount / commission — kit Dialog. */}
      <Dialog
        open={!!editTarget}
        onClose={() => {
          if (!updateMutation.isPending) setEditTarget(null);
        }}
        title={`Edit ${editTarget?.displayName ?? "promoter"}`}
        footer={
          <>
            <button
              disabled={updateMutation.isPending}
              onClick={() => setEditTarget(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white active:bg-white/5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={updateMutation.isPending}
              onClick={onEditSubmit}
              className="flex-1 rounded-xl py-3 font-semibold text-white disabled:opacity-60"
              style={{ backgroundColor: ACCENT }}
            >
              {updateMutation.isPending ? "Saving…" : "Save"}
            </button>
          </>
        }
      >
        <label className="block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
            Customer discount %
          </span>
          <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2">
            <input
              value={editCustomerDiscountInput}
              onChange={(e) => setEditCustomerDiscountInput(e.target.value)}
              inputMode="decimal"
              disabled={updateMutation.isPending}
              className="flex-1 bg-transparent font-mono text-[17px] text-white outline-none disabled:opacity-50"
            />
            <span className="font-mono text-[15px] text-white/50">%</span>
          </div>
        </label>
        <label className="mt-4 block">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-white/40">
            Promoter commission %
          </span>
          <div className="mt-1.5 flex items-center gap-2 rounded-xl bg-white/6 px-3 py-2">
            <input
              value={editPromoterCommissionInput}
              onChange={(e) => setEditPromoterCommissionInput(e.target.value)}
              inputMode="decimal"
              disabled={updateMutation.isPending}
              className="flex-1 bg-transparent font-mono text-[17px] text-white outline-none disabled:opacity-50"
            />
            <span className="font-mono text-[15px] text-white/50">%</span>
          </div>
        </label>
        <p className="mt-2 text-[11px] leading-4 text-white/35">
          Applies to future orders only — past orders keep their locked values.
        </p>
      </Dialog>

      {/* Remove confirmation — kit Dialog. */}
      <Dialog
        open={!!removeTarget}
        onClose={() => {
          if (!removeMutation.isPending) setRemoveTarget(null);
        }}
        title="Remove promoter"
        footer={
          <>
            <button
              disabled={removeMutation.isPending}
              onClick={() => setRemoveTarget(null)}
              className="flex-1 rounded-xl border border-white/10 py-3 font-semibold text-white active:bg-white/5 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              disabled={removeMutation.isPending}
              onClick={() => {
                if (removeTarget) removeMutation.mutate(removeTarget.id);
              }}
              className="flex-1 rounded-xl bg-rose-500 py-3 font-semibold text-white disabled:opacity-50"
            >
              {removeMutation.isPending ? "Removing…" : "Remove"}
            </button>
          </>
        }
      >
        <p className="text-sm leading-5 text-white/60">
          Remove{" "}
          <span className="font-semibold text-white">
            {removeTarget?.displayName || "this promoter"}
          </span>
          ? Their link stops attributing immediately. Past attributions and
          ledger earnings are kept.
        </p>
      </Dialog>
    </div>
  );
}

export default EventPromotersScreen;
