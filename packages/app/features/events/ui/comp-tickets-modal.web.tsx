"use client";

/**
 * CompTicketsModal — WEB fork of the native comp sheet. Same props, same
 * server contract (`bulk-comp-tickets` via `bulkCompTickets`), same shared
 * logic (`lib/tickets/comp-recipients`); only the presentation differs.
 *
 * Law 3: raw semantic HTML + Tailwind, NativeWind interop off. The shell is
 * the project's web `BottomSheet` (portal, scrim, Escape, scroll lock) rather
 * than a second dialog implementation.
 *
 * Form state (tier, quantity, recipients, note) lives in the attendees Zustand store,
 * never useState. Tiers and the comp result are SERVER state and live in
 * TanStack Query — `mutation.data` is the result, `mutation.isPending` is the
 * in-flight flag.
 *
 * Issued is not delivered. The result panel keeps them in two columns so a
 * host cannot read "5 issued" as "5 people got an email".
 *
 * Phone comps come back as single-use claim links. DVNT sends no SMS: each
 * row opens the host's SMS app through an `sms:` URL, one person per tap.
 */

import { semantic } from "@dvnt/app/lib/theme";
import { useEffect, useMemo } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Gift, Check, AlertCircle, Mail, MessageSquare, Share2, Copy } from "lucide-react";
import { ticketsApi } from "@dvnt/app/lib/api/tickets";
import { searchApi } from "@dvnt/app/lib/api/search";
import { bulkCompTickets, type CompResult } from "@dvnt/app/lib/api/privileged";
import { BottomSheet } from "@dvnt/app/components/bottom-sheet.web";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAttendeesStore } from "@dvnt/app/lib/stores/attendees-store";
import { useCompClaimSendStore } from "@dvnt/app/lib/stores/comp-claim-send-store";
import type { ClaimSendStatus } from "@dvnt/app/lib/tickets/comp-claim-message";
import { copyShareUrl } from "@dvnt/app/lib/deep-linking/share-link";
import { tierAccent } from "@dvnt/app/lib/theme/tier-colors";
import {
  MAX_COMP_RECIPIENTS,
  COMP_QUANTITIES,
  compClaimLinkLabel,
  canSubmitComp,
  parseCompRecipients,
  summarizeCompResult,
  compEmailPresentation,
} from "@dvnt/app/lib/tickets/comp-recipients";

const MAX_NOTE = 240;
const ACCENT = semantic.info;

interface Tier {
  id: string;
  name: string;
  tier?: string;
  price_cents?: number;
  quantity_total?: number | null;
  quantity_sold?: number | null;
  is_active?: boolean;
}

interface Props {
  visible: boolean;
  onClose: () => void;
  eventId: number;
  eventTitle?: string;
  onSuccess?: (result: CompResult) => void;
}

/**
 * Two numbers, side by side, because they are two different facts. A ticket
 * that exists and an email that arrived are reported separately everywhere
 * else in this flow; flattening them into one "sent" count here would undo
 * that.
 */
function ResultPanel({ result }: { result: CompResult }) {
  const s = summarizeCompResult(result);
  const email = compEmailPresentation(result);
  const failed = (result.delivery ?? []).filter((d) => d.status === "failed" || d.status === "not_available");
  return (
    <div>
      <div className="grid grid-cols-2 overflow-hidden rounded-2xl border border-white/10">
        <div className="px-4 py-4">
          <p className="text-[32px] font-bold leading-none tabular-nums text-white">
            {s.totalIssued}
          </p>
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-white/45">
            Tickets issued
          </p>
          <p className="mt-1 text-[13px] text-white/50">
            {s.issued} to accounts
            {s.guestIssued ? ` · ${s.guestIssued} to guests` : ""}
            {s.phoneIssued ? ` · ${s.phoneIssued} by phone` : ""}
            {result.tier ? ` · ${result.tier}` : ""}
          </p>
        </div>
        <div className="border-l border-white/10 px-4 py-4">
          <p
            className="text-[32px] font-bold leading-none tabular-nums"
            style={{ color: s.undelivered > 0 ? "#F59E0B" : ACCENT }}
          >
            {email.unknown ? "—" : s.delivered}
          </p>
          <p className="mt-2 text-[11px] font-semibold uppercase tracking-wider text-white/45">
            {email.label}
          </p>
          <p className="mt-1 text-[13px] text-white/50">
            {email.detail}
          </p>
        </div>
      </div>

      <p className="mt-3 text-[13px] text-white/60">{email.explanation}</p>
      {email.unknown && <p className="mt-2 text-[13px] text-amber-300">{email.unknown}</p>}
      {email.phoneNotice && <p className="mt-2 text-[13px] text-white/60">{email.phoneNotice}</p>}

      {failed.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-amber-400/25 bg-amber-400/8 p-4">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-amber-300">
            <Mail size={14} /> Tickets issued; email needs attention
          </p>
          <ul className="mt-2 space-y-1">
            {failed.map((d, index) => (
              <li key={`${d.recipient}-${index}`} className="text-[13px] text-white/60">
                {d.recipient} — {d.error || "not confirmed sent"}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-[13px] text-white/45">
            {email.failureNotice}
          </p>
        </div>
      ) : null}

      {s.claimLinks > 0 ? <ClaimLinksPanel /> : null}

      {result.skipped.length > 0 ? (
        <div className="mt-4 rounded-2xl border border-white/10 p-4">
          <p className="flex items-center gap-2 text-[13px] font-semibold text-white/70">
            <AlertCircle size={14} /> {result.skipped.length} skipped
          </p>
          <ul className="mt-2 space-y-1">
            {result.skipped.slice(0, 8).map((sk, i) => (
              <li key={`${sk.recipient}-${i}`} className="text-[13px] text-white/50">
                {sk.recipient} — {sk.reason}
              </li>
            ))}
          </ul>
          {result.skipped.length > 8 ? (
            <p className="mt-1 text-[13px] text-white/40">
              and {result.skipped.length - 8} more
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

const STATUS_LABEL: Record<ClaimSendStatus, string> = {
  pending: "Not texted yet",
  sent: "Texted",
  opened: "Opened in Messages",
  shared: "Shared",
  cancelled: "Not sent",
  failed: "Couldn't open Messages",
};

/**
 * One row, one person, one link. There is no "text everyone" here: an sms:
 * URL hands off and returns at once, so a loop would open every composer at
 * the same moment. Copy is for a desktop with no SMS app.
 */
function ClaimLinksPanel() {
  const links = useCompClaimSendStore((s) => s.links);
  const statuses = useCompClaimSendStore((s) => s.statuses);
  const active = useCompClaimSendStore((s) => s.active);
  const text = useCompClaimSendStore((s) => s.text);
  const share = useCompClaimSendStore((s) => s.share);
  const showToast = useUIStore((s) => s.showToast);
  return (
    <div className="mt-4 rounded-2xl border border-cyan-300/25 p-4">
      <p className="flex items-center gap-2 text-[13px] font-semibold text-cyan-200">
        <MessageSquare size={14} /> Text each ticket’s claim link
      </p>
      <p className="mt-1 text-[13px] text-white/50">
        Each link works once and goes out from your number. Comping the same
        number again replaces its unclaimed links.
      </p>
      <ul className="mt-3 divide-y divide-white/8">
        {links.map((link) => {
          const status = statuses[link.ticket_id] ?? "pending";
          const label = compClaimLinkLabel(links, link);
          return (
            <li key={link.ticket_id} className="flex items-center gap-2 py-2.5">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[14px] font-semibold text-white">
                  {label}
                </span>
                <span
                  className={`text-[12px] ${
                    status === "failed" ? "text-red-300" : "text-white/45"
                  }`}
                >
                  {link.reissued ? "New link, the old one stopped working. " : ""}
                  {STATUS_LABEL[status]}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Copy link for ${label}`}
                onClick={() => {
                  copyShareUrl(link.url);
                  showToast("success", "Link copied", `Send it to ${link.recipient} only.`);
                }}
                className="rounded-lg bg-white/8 p-2 text-white hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
              >
                <Copy size={15} />
              </button>
              <button
                type="button"
                aria-label={`Share link for ${label}`}
                disabled={active !== null}
                onClick={() => void share(link.ticket_id)}
                className="rounded-lg bg-white/8 p-2 text-white hover:bg-white/12 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
              >
                <Share2 size={15} />
              </button>
              <button
                type="button"
                disabled={active !== null}
                aria-label={`Text link to ${label}`}
                onClick={() => void text(link.ticket_id)}
                className="flex items-center gap-1.5 rounded-lg bg-white px-3 py-2 text-[13px] font-semibold text-black disabled:opacity-40 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
              >
                <MessageSquare size={14} />
                {status === "pending" ? "Text" : "Text again"}
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CompTicketsModal({
  visible,
  onClose,
  eventId,
  eventTitle,
  onSuccess,
}: Props) {
  const showToast = useUIStore((s) => s.showToast);
  const loadClaimLinks = useCompClaimSendStore((s) => s.load);
  const resetClaimLinks = useCompClaimSendStore((s) => s.reset);
  const quantity = useAttendeesStore((s) => s.compQuantity);
  const setQuantity = useAttendeesStore((s) => s.setCompQuantity);
  const tierId = useAttendeesStore((s) => s.compTierId);
  const setTierId = useAttendeesStore((s) => s.setCompTierId);
  const recipientsRaw = useAttendeesStore((s) => s.compRecipients);
  const setRecipientsRaw = useAttendeesStore((s) => s.setCompRecipients);
  const userQuery = useAttendeesStore((s) => s.compUserQuery);
  const setUserQuery = useAttendeesStore((s) => s.setCompUserQuery);

  // Typing a username from memory is the slowest, most error-prone way to comp
  // a member — one wrong character silently becomes a guest-email comp or
  // nothing at all. Search the same directory every other picker uses.
  const userResults = useQuery({
    queryKey: ["comp-user-search", userQuery.trim()],
    queryFn: () => searchApi.searchUsers(userQuery.trim(), 8),
    enabled: userQuery.trim().length >= 2,
    staleTime: 30_000,
  });

  const alreadyAdded = useMemo(() => {
    const set = new Set<string>();
    for (const raw of recipientsRaw.split(/[\s,;]+/)) {
      const v = raw.trim().replace(/^@/, "").toLowerCase();
      if (v) set.add(v);
    }
    return set;
  }, [recipientsRaw]);

  const addRecipient = (username: string) => {
    const handle = username.replace(/^@/, "");
    if (alreadyAdded.has(handle.toLowerCase())) return;
    const sep = recipientsRaw.trim().length === 0 ? "" : ", ";
    setRecipientsRaw(`${recipientsRaw.trim()}${sep}@${handle}`);
    setUserQuery("");
  };
  const note = useAttendeesStore((s) => s.compNote);
  const setNote = useAttendeesStore((s) => s.setCompNote);

  const tiersQuery = useQuery({
    queryKey: ["event-ticket-types", eventId],
    queryFn: () => ticketsApi.getTicketTypes(String(eventId)),
    enabled: visible && eventId > 0,
  });
  const tiers = useMemo(
    () =>
      ((tiersQuery.data ?? []) as Tier[]).filter((t) => t.is_active !== false),
    [tiersQuery.data],
  );

  // Default to the first active tier once they land. The store is cleared on
  // open, so this only ever fills an empty selection, never overrides a choice.
  useEffect(() => {
    if (visible && !tierId && tiers.length > 0) setTierId(tiers[0]!.id);
  }, [visible, tierId, tiers, setTierId]);

  const preview = useMemo(
    () => parseCompRecipients(recipientsRaw),
    [recipientsRaw],
  );

  const mutation = useMutation({
    mutationFn: () =>
      bulkCompTickets(eventId, tierId!, preview.entries, note.trim() || undefined, quantity),
    onSuccess: (res) => {
      loadClaimLinks(res.claim_links ?? [], eventTitle);
      onSuccess?.(res);
      const s = summarizeCompResult(res);
      if (s.totalIssued > 0) {
        showToast(
          s.undelivered > 0 ? "warning" : "success",
          "Tickets comped",
          [
            `${s.totalIssued} issued`,
            s.guestIssued ? `${s.guestIssued} guest tickets` : "",
            s.claimLinks ? `${s.claimLinks} to text` : "",
            s.undelivered
              ? `${s.undelivered} email${s.undelivered === 1 ? "" : "s"} not confirmed sent`
              : "",
            s.skipped ? `${s.skipped} skipped` : "",
          ]
            .filter(Boolean)
            .join(", ") + ".",
        );
      } else if (s.claimLinks > 0) {
        showToast("success", "Links ready", `${s.claimLinks} to text.`);
      } else if (s.skipped > 0) {
        showToast(
          "warning",
          "Nothing issued",
          `${s.skipped} recipient${s.skipped === 1 ? "" : "s"} skipped.`,
        );
      }
    },
    onError: (err: Error) => {
      showToast("error", "Comp failed", err?.message || "Couldn't comp tickets.");
    },
  });

  const result = mutation.data ?? null;
  const sending = mutation.isPending;
  const ready = canSubmitComp({ tierId, preview, sending, quantity });

  // A send in flight owns the sheet — closing mid-request would leave the host
  // with no idea which tickets were issued.
  const handleClose = () => {
    if (sending) return;
    mutation.reset();
    resetClaimLinks();
    onClose();
  };

  const footer = result ? (
    <button
      type="button"
      onClick={handleClose}
      className="rounded-xl bg-white px-5 py-2.5 text-[15px] font-semibold text-black active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
    >
      Done
    </button>
  ) : (
    <>
      <p className="mr-auto text-[13px] tabular-nums text-white/45">
        {preview.entries.length === 0
          ? "No recipients yet"
          : `${preview.entries.length} recipient${
              preview.entries.length === 1 ? "" : "s"
            } · ${preview.members} member${
              preview.members === 1 ? "" : "s"
            } · ${preview.emails} email${preview.emails === 1 ? "" : "s"} · ${
              preview.phones
            } phone${preview.phones === 1 ? "" : "s"}`}
      </p>
      <button
        type="button"
        onClick={() => mutation.mutate()}
        disabled={!ready}
        className="flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-[15px] font-semibold text-black disabled:cursor-not-allowed disabled:opacity-40 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
      >
        {sending ? (
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/20 border-t-black" />
        ) : (
          <Gift size={16} />
        )}
        {sending
          ? "Comping…"
          : `Comp up to ${preview.entries.length * quantity} ticket${
              preview.entries.length * quantity === 1 ? "" : "s"
            }`}
      </button>
    </>
  );

  return (
    <BottomSheet
      open={visible}
      onClose={handleClose}
      title="Comp tickets"
      footer={footer}
    >
      {result ? (
        <ResultPanel result={result} />
      ) : (
        <div className="space-y-5">
          {/* The toast is gone in four seconds and the host is still looking
              at a full form. This stays until they act on it.
              "Failed" is not "issued nothing": a dropped response can follow a
              server that already minted the tickets, so this never claims the
              batch didn't land — it sends the host to the roster to look,
              which is the one place that actually knows. */}
          {mutation.isError ? (
            <div
              role="alert"
              className="rounded-2xl border border-red-400/30 bg-red-400/8 p-4"
            >
              <p className="flex items-center gap-2 text-[13px] font-semibold text-red-300">
                <AlertCircle size={14} /> The comp didn&apos;t come back
              </p>
              <p className="mt-1 text-[13px] text-white/60">
                {mutation.error?.message || "The request didn't go through."}{" "}
                Close this and check the roster before sending again — some
                tickets may already have been issued.
              </p>
            </div>
          ) : null}

          {eventTitle ? (
            <p className="text-[13px] text-white/45">
              Free tickets for{" "}
              <span className="font-semibold text-white/80">{eventTitle}</span>
            </p>
          ) : null}

          <fieldset className="min-w-0">
            <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/45">
              Tier
            </legend>
            {tiersQuery.isLoading ? (
              <p className="text-[13px] text-white/40">Loading tiers…</p>
            ) : tiers.length === 0 ? (
              // ponytail: `ticketsApi.getTicketTypes` swallows its error and
              // returns [], so "no tiers" and "the request failed" arrive
              // identical here. Rather than assert a cause we can't know, say
              // what came back and offer the retry that covers both. Fixing it
              // properly means changing that shared API — out of this surface.
              <div>
                <p className="text-[13px] text-white/45">
                  No active ticket tiers came back for this event.
                </p>
                <button
                  type="button"
                  onClick={() => tiersQuery.refetch()}
                  className="mt-2 rounded-lg bg-white/8 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60"
                >
                  Try again
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                {tiers.map((t) => {
                  const selected = tierId === t.id;
                  const remaining =
                    t.quantity_total != null
                      ? Math.max(
                          0,
                          Number(t.quantity_total) - Number(t.quantity_sold || 0),
                        )
                      : null;
                  const accent = tierAccent((t.tier as never) || "ga");
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTierId(t.id)}
                      aria-pressed={selected}
                      className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-left transition-colors ${
                        selected
                          ? "border-white/70 bg-white/10"
                          : "border-white/12 hover:bg-white/5"
                      } focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60`}
                    >
                      {selected ? <Check size={14} color={accent} /> : null}
                      <span className="text-[14px] font-semibold text-white">
                        {t.name}
                      </span>
                      <span className="text-[12px] tabular-nums text-white/45">
                        {remaining != null ? `${remaining} left` : "Unlimited"}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>

          <fieldset disabled={sending} className="min-w-0">
            <legend className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-white/45">
              Total tickets per recipient
            </legend>
            <div className="flex gap-2">
              {COMP_QUANTITIES.map((value) => (
                <button
                  key={value}
                  type="button"
                  disabled={sending}
                  aria-label={`${value} ticket${value === 1 ? "" : "s"} per recipient`}
                  aria-pressed={quantity === value}
                  onClick={() => setQuantity(value)}
                  className={`min-w-12 rounded-xl border px-4 py-2 text-[15px] font-semibold text-white ${quantity === value ? "border-cyan-300 bg-cyan-300/10" : "border-white/12 hover:bg-white/5"} disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60`}
                >
                  {value}
                </button>
              ))}
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-white/45">
              Up to 3 per recipient in this tier. Existing tickets count toward
              this total; sending again only adds any missing tickets. Active,
              unused tickets can be transferred from the owner’s DVNT account.
            </p>
          </fieldset>

          <div>
            <label
              htmlFor="comp-user-search"
              className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-white/45"
            >
              Find a member
            </label>
            <input
              id="comp-user-search"
              value={userQuery}
              onChange={(e) => setUserQuery(e.target.value)}
              disabled={sending}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="Search by name or username"
              className="mb-2 w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/30 focus:ring-2 focus:ring-cyan-400/40 disabled:opacity-50"
            />
            {userQuery.trim().length >= 2 ? (
              <div className="mb-3 overflow-hidden rounded-xl border border-white/10">
                {userResults.isPending ? (
                  <p className="px-3 py-3 text-[13px] text-white/45">Searching…</p>
                ) : (userResults.data?.docs.length ?? 0) === 0 ? (
                  <p className="px-3 py-3 text-[13px] text-white/45">
                    No member matches “{userQuery.trim()}”. You can still type an
                    email below to send a guest ticket.
                  </p>
                ) : (
                  userResults.data!.docs.map((u) => {
                    const added = alreadyAdded.has(u.username.toLowerCase());
                    return (
                      <button
                        key={u.id}
                        type="button"
                        disabled={added || sending}
                        onClick={() => addRecipient(u.username)}
                        className="flex w-full items-center gap-3 border-b border-white/6 px-3 py-2.5 text-left last:border-b-0 active:bg-white/5 disabled:opacity-45"
                      >
                        {u.avatar ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={u.avatar}
                            alt=""
                            className="h-8 w-8 rounded-lg object-cover"
                          />
                        ) : (
                          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/8 text-[12px] font-bold text-white/70">
                            {u.username.slice(0, 2).toUpperCase()}
                          </span>
                        )}
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-[14px] font-semibold text-white">
                            {u.name}
                          </span>
                          <span className="truncate text-[12px] text-white/45">
                            @{u.username}
                          </span>
                        </span>
                        <span className="shrink-0 text-[12px] font-semibold text-cyan-300">
                          {added ? "Added" : "Add"}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            ) : null}

            <label
              htmlFor="comp-recipients"
              className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-white/45"
            >
              Recipients
            </label>
            <textarea
              id="comp-recipients"
              value={recipientsRaw}
              onChange={(e) => setRecipientsRaw(e.target.value)}
              disabled={sending}
              rows={4}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="@username, friend@example.com, +1 415 555 0134"
              className="w-full resize-y rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/30 focus:ring-2 focus:ring-cyan-400/40 disabled:opacity-50"
            />
            {preview.overLimit ? (
              <p className="mt-2 text-[13px] text-amber-300">
                {preview.entries.length} recipients — {MAX_COMP_RECIPIENTS} is
                the most one batch can carry. Split the list.
              </p>
            ) : null}
            <p className="mt-2 text-[13px] leading-relaxed text-white/45">
              A DVNT username gets wallet tickets and a ticket email when a verified account email is available. An email with
              no account gets guest ticket links by email. A phone number gets
              one claim link per ticket that you text from your own phone; they
              sign in to claim each ticket, and each link works once. Separate entries with a
              comma, semicolon, or new line.
            </p>
          </div>

          <div>
            <label
              htmlFor="comp-note"
              className="mb-2 block text-[11px] font-semibold uppercase tracking-wider text-white/45"
            >
              Note (optional)
            </label>
            <input
              id="comp-note"
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, MAX_NOTE))}
              disabled={sending}
              placeholder="e.g. Friends of the venue — see you at the door."
              className="w-full rounded-xl border border-white/10 bg-white/5 px-3 py-2.5 text-[15px] text-white placeholder:text-white/30 outline-none focus:border-white/30 focus:ring-2 focus:ring-cyan-400/40 disabled:opacity-50"
            />
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
