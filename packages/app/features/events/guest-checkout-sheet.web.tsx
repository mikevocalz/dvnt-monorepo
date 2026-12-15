"use client";
/**
 * GuestCheckoutSheet (web) — signed-out ticket purchase (Phase 5.6.3).
 * Collects birthday for eligibility and buyer contact/quantity, calls guest-checkout
 * (which returns a hosted Stripe Checkout Session URL, or issues a free ticket
 * directly), and redirects the browser there. Card data never touches us; on
 * payment the stripe-webhook issues and emails the ticket(s). Account creation
 * is optional and separate; guest purchases send no profile-provisioning fields.
 * State lives in useGuestCheckoutStore (Zustand, no useState).
 */
import { semantic } from "@dvnt/app/lib/theme";
import { checkFullName, parseWebGuestTicketContact } from "@dvnt/app/lib/checkout/profile-fields";
import { useEffect, useId, useRef } from "react";
import { isGuestBirthdayFieldError, parseGuestBirthday } from "@dvnt/app/lib/checkout/guest-birthday";
import { Minus, Plus, Lock, CheckCircle2 } from "lucide-react";
import { supabase } from "@dvnt/app/lib/supabase/client";
import { useGuestCheckoutStore } from "@dvnt/app/lib/stores/guest-checkout-store";
import { useEvent } from "@dvnt/app/lib/hooks/use-events";
import { formatEventWhen } from "@dvnt/app/lib/events/event-time";
import { guestQuoteReady, guestQuoteSelectionKey } from "@dvnt/app/lib/tickets/guest-checkout-quote";
import { useGuestCheckoutQuote } from "./use-guest-checkout-quote.web";
import { GuestCheckoutCode } from "./guest-checkout-code.web";
import { EVENT_LYNK_REFUSAL_COPY } from "@dvnt/app/features/sneaky-lynk/errors";
import { BottomSheet } from "@dvnt/app/components/bottom-sheet.web";

export function GuestCheckoutSheet() {
  const s = useGuestCheckoutStore();
  const birthdayRef = useRef<HTMLInputElement>(null);
  const birthdayId = useId();
  useGuestCheckoutQuote();
  // Door time in the venue's zone, from the detail query the sheet opened on.
  const { data: event } = useEvent(s.eventId);
  const eventWhen = formatEventWhen((event as any)?.fullDate, event as any);
  const patch = s.patch;
  const eventId = s.eventId;
  const open = s.open;
  const requestKey = s.requestKey;
  // Fetch this event's attendee-name requirement (anon can read public events).
  useEffect(() => {
    if (!open || !eventId) return;
    let cancelled = false;
    supabase
      .from("events")
      .select("attendee_name_requirement, refund_policy, refund_days_before")
      .eq("id", Number(eventId))
      .single()
      .then(({ data }) => {
        if (!cancelled && data)
          patch({
            nameRequirement: data.attendee_name_requirement ?? "off",
            refundPolicy: data.refund_policy ?? "before_event",
            refundDaysBefore: data.refund_days_before ?? null,
          });
      });
    return () => {
      cancelled = true;
    };
  }, [open, eventId, patch]);

  if (!s.open) return null;

  const collectNames = s.quantity > 1 || s.nameRequirement !== "off";
  const namesRequired = s.nameRequirement === "required";

  const quote = s.quoteSelectionKey === guestQuoteSelectionKey(s) ? s.quote : null;
  const total = quote ? quote.total_cents / 100 : null;
  const ready = guestQuoteReady(s);

  const showBirthdayError = (message: string) => {
    s.patch({ birthdayError: message, error: null, loading: false });
    const focusBirthday = () => {
      const current = useGuestCheckoutStore.getState();
      if (!current.open || current.requestKey !== requestKey || !current.birthdayError) return;
      birthdayRef.current?.focus({ preventScroll: true });
      birthdayRef.current?.scrollIntoView?.({ block: "center" });
    };
    // The input is disabled during submission; refocus after it re-enables.
    if (birthdayRef.current?.disabled) requestAnimationFrame(focusBirthday);
    else focusBirthday();
  };

  const checkout = async () => {
    const current = useGuestCheckoutStore.getState();
    if (current.loading || !current.open || guestQuoteSelectionKey(current) !== guestQuoteSelectionKey(s)) return;
    if (!guestQuoteReady(current)) {
      s.patch({ error: "Apply your code and review the ticket total before paying." });
      return;
    }
    const birthday = parseGuestBirthday(current.birthday);
    if (!birthday.ok) {
      showBirthdayError(birthday.message);
      return;
    }
    const contact = parseWebGuestTicketContact(s);
    const name = checkFullName(s.name);
    if (!contact.ok || !name.ok) {
      s.patch({ error: !contact.ok ? contact.message : !name.ok ? name.message : "Check your contact details." });
      return;
    }
    if (namesRequired) {
      for (let i = 0; i < s.quantity; i++) {
        if (!(s.attendeeNames[i] ?? "").trim()) {
          s.patch({ error: "Enter a name for each ticket." });
          return;
        }
      }
    }
    s.patch({ loading: true, error: null, birthdayError: null });
    let result;
    try {
      result = await supabase.functions.invoke("guest-checkout", {
      body: { action: "checkout", checkout_contact_version: 1, web_ticket_checkout: {
        event_id: Number(s.eventId),
        ticket_type_id: s.tierId,
        quantity: s.quantity,
        guest_email: contact.email,
        guest_username: contact.username,
        guest_name: name.value,
        guest_phone: contact.phone,
        guest_birthday: birthday.value,
        idempotency_key: s.requestKey,
        discount_code: s.discountCode,
        promoter_code: s.trackedPromoterCode,
        expected_quote_key: quote!.quote_key,
        ...(collectNames ? { attendee_names: s.attendeeNames.slice(0, s.quantity) } : {}),
      } },
      });
    } catch {
      if (useGuestCheckoutStore.getState().requestKey === requestKey)
        s.patch({ loading: false, error: "Could not reach checkout. Please try again." });
      return;
    }
    // A response for a dismissed/previous sheet must not redirect another event.
    if (!useGuestCheckoutStore.getState().open || useGuestCheckoutStore.getState().requestKey !== requestKey) return;
    const { data, error } = result;
    let url: string | undefined;
    let message = "Could not start checkout.";
    if (error) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const j = await (error as any).context?.json?.();
        if (j?.error?.message) message = j.error.message;
        if (j?.error?.code === "sign_in_required") message = EVENT_LYNK_REFUSAL_COPY.sign_in_required;
        if (isGuestBirthdayFieldError(j?.error?.code)) {
          showBirthdayError(message);
          return;
        }
        if (["quote_changed", "invalid_discount"].includes(j?.error?.code))
          s.patch({ quote: null, quoteRevision: s.quoteRevision + 1 });
      } catch {
        /* ignore */
      }
    } else if (data?.ok && data.webTicketContactVersion !== 1) {
      message = "Could not verify your ticket contact. Refresh before retrying.";
    } else if (data?.ok && data.url) {
      url = data.url;
    } else if (data?.ok && data.free) {
      // $0 tier — issued directly, no Stripe redirect. The ticket email
      // carries the QR + lookup link.
      s.patch({
        loading: false,
        done: true,
        birthday: "",
        resultCount: data.count ?? s.quantity,
        error: null,
      });
      return;
    } else if (data?.error?.message) {
      message = data.error.message;
      if (isGuestBirthdayFieldError(data.error.code)) {
        showBirthdayError(message);
        return;
      }
    }
    if (url) {
      s.patch({ birthday: "" });
      // Redirect to Stripe's hosted checkout.
      window.location.href = url;
      return;
    }
    s.patch({ loading: false, error: message });
  };

  const isFree = quote?.total_cents === 0;

  return (
    <BottomSheet open={s.open} onClose={s.close} title={s.done ? "" : "Checkout"}>
      {s.done ? (
        <div className="flex flex-col items-center gap-3 py-6 text-center">
          <CheckCircle2 size={48} color={semantic.info} />
          <h2 className="text-xl font-extrabold">You&apos;re in!</h2>
          <p className="max-w-[300px] text-sm text-white/70">
            {s.resultCount > 1 ? `${s.resultCount} tickets are` : "Your ticket is"} on the way
            to <b className="text-white">{s.email}</b>, each with its own QR for the door.
          </p>
          <p className="max-w-[300px] text-xs text-white/50">
            No account is needed to use your ticket. Creating a DVNT account is optional.
          </p>
          <button
            onClick={s.close}
            className="mt-2 h-12 w-full rounded-xl bg-white/10 font-bold text-white"
          >
            Done
          </button>
        </div>
      ) : (
      <div className="flex flex-col gap-4">
        <div>
          <div className="font-bold">{s.tierName || "Ticket"}</div>
          <div className="text-sm text-white/50">{s.eventTitle}</div>
          {eventWhen ? <div className="text-sm text-white/50">{eventWhen}</div> : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor={birthdayId} className="text-sm font-semibold text-white">Birthday <span className="text-xs font-medium text-white/65">(required)</span></label>
          <input
            id={birthdayId}
            ref={birthdayRef}
            disabled={s.loading}
            type="text"
            inputMode="numeric"
            autoComplete="bday"
            required
            value={s.birthday}
            aria-invalid={Boolean(s.birthdayError)}
            aria-describedby={s.birthdayError ? `${birthdayId}-help ${birthdayId}-error` : `${birthdayId}-help`}
            onChange={(e) => s.patch({ birthday: e.target.value, birthdayError: null, error: null })}
            placeholder="MM/DD/YYYY"
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-base text-white placeholder:text-white/45 outline-none focus:border-[#3FDCFF]"
          />
          <p id={`${birthdayId}-help`} className="text-xs text-white/65">Use MM/DD/YYYY or 8 digits. We use this to check age eligibility.</p>
          {s.birthdayError ? <p id={`${birthdayId}-error`} role="alert" className="text-sm text-[#FC253A]">{s.birthdayError}</p> : null}
        </div>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium uppercase tracking-wide text-white/45">Email</span>
          <input
            disabled={s.loading}
            type="email"
            required
            inputMode="email"
            autoComplete="email"
            value={s.email}
            onChange={(e) => s.patch({ email: e.target.value, error: null })}
            placeholder="you@email.com"
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-sm text-white placeholder:text-white/30 outline-none focus:border-info"
          />
          <span className="text-[11px] text-white/40">Your ticket arrives here.</span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium uppercase tracking-wide text-white/45">Full name</span>
          <input
            disabled={s.loading}
            type="text"
            autoComplete="name"
            maxLength={120}
            value={s.name}
            onChange={(e) => s.patch({ name: e.target.value, error: null })}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-sm text-white placeholder:text-white/30 outline-none focus:border-info"
          />
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium uppercase tracking-wide text-white/45">Ticket username</span>
          <input type="text" required disabled={s.loading} autoCapitalize="none" spellCheck={false}
            maxLength={31} value={s.username} onChange={(e) => s.patch({ username: e.target.value, error: null })}
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-sm text-white outline-none focus:border-info" />
          <span className="text-[11px] text-white/40">A label for ticket lookup. It does not create an account.</span>
        </label>

        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-medium uppercase tracking-wide text-white/45">Phone number</span>
          <input
            disabled={s.loading}
            type="tel"
            required
            aria-label="Phone number"
            inputMode="tel"
            autoComplete="tel"
            maxLength={32}
            value={s.phone}
            onChange={(e) => s.patch({ phone: e.target.value, error: null })}
            placeholder="+1 212 555 0123"
            className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-3 text-sm text-white placeholder:text-white/30 outline-none focus:border-info"
          />
          <span className="text-[11px] text-white/40">Used for ticket lookup at the door. No account needed.</span>
        </label>

        <div className="flex items-center justify-between">
          <span className="text-sm text-white/70">Quantity</span>
          <div className="flex items-center gap-3">
            <button
              onClick={() => s.patch({ quantity: Math.max(1, s.quantity - 1) })}
              disabled={s.loading || s.quantity <= 1}
              aria-label="Fewer"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 disabled:opacity-40"
            >
              <Minus size={16} color={semantic.text} />
            </button>
            <span className="w-6 text-center font-semibold">{s.quantity}</span>
            <button
              onClick={() => s.patch({ quantity: Math.min(10, s.quantity + 1) })}
              disabled={s.loading || s.quantity >= 10}
              aria-label="More"
              className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 disabled:opacity-40"
            >
              <Plus size={16} color={semantic.text} />
            </button>
          </div>
        </div>

        {collectNames ? (
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-medium uppercase tracking-wide text-white/45">
              {namesRequired ? "Name for each ticket" : "Guest names (optional)"}
            </span>
            <div className="flex flex-col gap-2">
              {Array.from({ length: s.quantity }).map((_, i) => (
                <input
                  key={i}
                  disabled={s.loading}
                  value={s.attendeeNames[i] ?? ""}
                  onChange={(e) => s.setAttendeeName(i, e.target.value)}
                  placeholder={`Ticket ${i + 1}${namesRequired ? "" : " (optional)"}`}
                  className="w-full rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white placeholder:text-white/30 outline-none focus:border-info"
                />
              ))}
            </div>
          </label>
        ) : null}

        <GuestCheckoutCode />

        <div className="flex items-center justify-between border-t border-white/10 pt-3">
          <span className="text-sm text-white/70">Total</span>
          <span className="font-bold">{total === null ? "Checking…" : isFree ? "Free" : `$${total.toFixed(2)}`}</span>
        </div>

        {!isFree ? (
          <p className="text-[11px] text-white/40">
            {refundLabel(s.refundPolicy, s.refundDaysBefore)}
          </p>
        ) : null}

        {s.error ? <p role="alert" className="text-sm text-signal">{s.error}</p> : null}

        <button
          onClick={checkout}
          disabled={s.loading || !ready}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-linear-to-r from-info to-violet font-bold text-white disabled:opacity-50"
        >
          <Lock size={16} color={semantic.text} />
          {s.loading
            ? "Starting…"
            : isFree
              ? "Get free tickets"
              : total === null ? "Review ticket total" : `Pay $${total.toFixed(2)}`}
        </button>
        <p className="text-center text-[11px] text-white/40">
          {isFree ? "We'll email your free ticket." : "Secure checkout by Stripe."}{" "}
          No DVNT account required.
        </p>
      </div>
      )}
    </BottomSheet>
  );
}

/** Buyer-facing refund-policy line (mirrors ticket-refund enforcement). */
function refundLabel(policy: string, daysBefore: number | null): string {
  switch (policy) {
    case "none":
      return "All sales final — no refunds.";
    case "always":
      return "Refundable anytime before the event.";
    case "days_before":
      return `Refundable up to ${daysBefore ?? 0} day${daysBefore === 1 ? "" : "s"} before the event.`;
    case "before_event":
    default:
      return "Refundable until the event starts.";
  }
}
