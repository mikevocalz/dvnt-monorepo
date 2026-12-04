"use client";
import { useQueryClient } from "@tanstack/react-query";
import { EventLynkSetup } from "./ui/EventLynkSetup.web";
import { EventFollowupSettings } from "./ui/followup-settings.web";
import { isAdmissionCategory, defaultTicketTypeName } from "@dvnt/app/lib/tickets/ticket-category";
import { eventTypeOptions } from "@dvnt/app/lib/events/event-type";
import { EVENT_FLYER_ASPECT, EVENT_FLYER_GUIDANCE } from "@dvnt/app/lib/events/flyer-layout";
/**
 * Edit Event — WEB (@dvnt/app/features/events/event-edit). Real web port of the
 * native editor `(protected)/events/[id]/edit.tsx`. Single-page sectioned form
 * (Cover · Details · When & Where · Pricing & Visibility · Ticket Tiers · More)
 * that PREFILLS from the fetched event (useEvent) and persists via the SAME data
 * hooks the native screen uses: useUpdateEvent for the event row and
 * ticketTypesApi.create/update/deactivate for the per-tier CRUD diff.
 *
 * Conventions: NativeWind interop OFF — Tailwind className on raw DOM tags only,
 * no <View>/<Text>. State lives in the dedicated Zustand edit store (never
 * useState). Date/time via <input type="datetime-local">. Cover/flyer via file
 * input + object-URL preview (9:16 portrait). Navigation via solito useRouter.
 */

import { useEffect, useRef, useState } from "react";
import { useEventFlyerPreparation } from "@dvnt/app/lib/media/use-event-flyer-preparation.web";
import { useParams, useRouter } from "solito/navigation";
import { uploadToServer } from "@dvnt/app/lib/server-upload";
import {
  Calendar,
  DollarSign,
  Users,
  Tag,
  Video,
  ImagePlus,
  Plus,
  X,
  Search,
  UserPlus,
} from "lucide-react";
import { FormField, useDirtyGuard } from "@dvnt/ui";
import { StickySaveBar } from "@dvnt/ui/sticky-save-bar-web";
import { useVisualViewportBottom } from "@dvnt/app/components/use-visual-viewport-bottom.web";
import { useEvent, useUpdateEvent } from "@dvnt/app/lib/hooks/use-events";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { canEditEvent, canManageStaff } from "@dvnt/app/lib/events/event-role";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import {
  EVENT_VISIBILITY_OPTIONS,
  eventVisibilityCopy,
  showsGuestList,
} from "@dvnt/app/lib/events/event-visibility-copy";
import { useEventGuestStore } from "@dvnt/app/lib/stores/event-guest-store";
import { getAuthToken } from "@dvnt/app/lib/auth-client";
import { getAuthIdFromStore } from "@dvnt/app/lib/auth/identity";
import { getSessionLifecycle, subscribeSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { createEventSaveSession } from "@dvnt/app/lib/events/event-save-session";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import {
  ticketTypesApi,
  TICKET_TYPE_CATEGORIES,
  TIER_TYPE_OPTIONS,
  TIER_VISIBILITY_OPTIONS,
} from "@dvnt/app/lib/api/ticket-types";
import {
  scheduleRowsToEntries,
  bandRowsToSubAllocations,
} from "@dvnt/app/lib/tickets/pricing";
import {
  useEventEditStore,
  eventAttendanceEditFields,
  TIER_LEVELS,
  type LocalTicketTier,
} from "@dvnt/app/lib/stores/event-edit-store";
import { addonsApi } from "@dvnt/app/lib/api/addons";
import { saveAddonCatalog } from "@dvnt/app/lib/events/save-addon-catalog";
import { catalogSaveNeedsReload } from "@dvnt/app/lib/events/catalog-save-error";
import {
  addonRecordToDraft,
} from "@dvnt/app/features/events/create/addon-form";
import { AddonsEditor } from "@dvnt/app/features/events/create/addons-editor.web";
import { resolveEventSchedule } from "@dvnt/app/features/events/create/event-form";
import { EventZonePickerWeb } from "@dvnt/app/features/events/ui/event-zone-picker.web";
import { EventPrivateFeedbackSettings } from "@dvnt/app/components/event/event-private-feedback-settings.web";
import { EventAttendanceCountField, EventAttendanceField } from "@dvnt/app/components/event/event-attendance-field.web";
import { EventPublicationFieldWeb } from "@dvnt/app/features/events/ui/event-publication-picker.web";
import {
  publishAtError,
  publishAtInstantToLocal,
  publishAtLocalToInstant,
} from "@dvnt/app/lib/events/event-publication";
import {
  deviceTimeZone,
  normalizeTimeZone,
  zonedIsoToLocalIso,
} from "@dvnt/app/lib/events/event-zone";
import {
  saleWindowInstantToLocal,
  saleWindowLabel,
  saleWindowLocalToInstant,
} from "@dvnt/app/lib/events/sale-window";
import { browserFileMime, typedBrowserFile } from "@dvnt/app/lib/media/browser-file-mime";

const inputCls =
  "w-full bg-white/[0.05] border border-white/12 rounded-xl px-3 h-11 text-[15px] text-white placeholder:text-white/40 outline-none focus:border-[#3FDCFF]/60";

const tierLevelColor: Record<string, string> = {
  free: "#3FDCFF",
  ga: "#34A2DF",
  vip: "#8A40CF",
  table: "#FF5BFC",
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`stalled at: ${label} (${ms / 1000}s)`)), ms),
    ),
  ]);
}

function Section({
  id,
  title,
  children,
}: {
  id?: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <h2 className="text-sm font-bold uppercase tracking-wider text-white/55 mb-3">
        {title}
      </h2>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

export function EventEditScreen() {
  const queryClient = useQueryClient();
  const params = useParams();
  const router = useRouter();
  const screenMounted = useRef(true);
  useEffect(() => {
    screenMounted.current = true;
    return () => { screenMounted.current = false; };
  }, []);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const id = String((params as any)?.id ?? "");

  const showToast = useUIStore((st) => st.showToast);
  const updateEventMutation = useUpdateEvent();
  const { data: event, isLoading } = useEvent(id);
  const currentUser = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  // The public host projection uses a different ID space. Ask the server for
  // this account's accepted role instead of comparing it with a display ID.
  const feedbackViewer = String(useAuthStore((state) => state.user?.authId || state.user?.id || ""));
  const editRole = useEventRole(id);
  const mayEdit = isAuthenticated && editRole.hasResolved && canEditEvent(editRole.role);
  const editAccess = useRef({ id, mayEdit });
  editAccess.current = { id, mayEdit };
  const s = useEventEditStore();
  const saveSession = useRef(createEventSaveSession());
  useEffect(() => {
    const unsubscribeSession = subscribeSessionLifecycle(() => saveSession.current.invalidate());
    const unsubscribeAuth = useAuthStore.subscribe((next, previous) => {
      if (next.user?.id !== previous.user?.id || next.user?.authId !== previous.user?.authId) {
        saveSession.current.invalidate();
        useEventEditStore.getState().reset();
      }
    });
    return () => {
      unsubscribeSession();
      unsubscribeAuth();
      saveSession.current.invalidate();
    };
  }, [id]);
  const flyerRef = useRef<HTMLInputElement>(null);
  const flyerPreparation = useEventFlyerPreparation(id);
  const [tierLoadFailed, setTierLoadFailed] = useState(false);
  const [addonLoadFailed, setAddonLoadFailed] = useState(false);
  const [catalogPending, setCatalogPending] = useState(true);
  // The shared store can retain the last draft after navigation. A reopened
  // editor must fetch fresh catalog rows, even for the same event ID.
  const hydrationScope = useRef<string | null>(null);
  // A flyer video upload can run for minutes; a bare "Saving…" for that long
  // reads as a hung app, which is what "it won't let me upload" looks like.
  const [uploadPct, setUploadPct] = useState<number | null>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  // ── Prefill from the fetched event (mirrors native fetchEvent) ──
  useEffect(() => {
    if (!event || !mayEdit || String(event.id) !== id) return;
    const hydrationAuthId = getAuthIdFromStore();
    const hydrationEpoch = getSessionLifecycle().epoch;
    const scope = JSON.stringify([id, hydrationAuthId, hydrationEpoch]);
    if (hydrationScope.current === scope && s.hydratedId === id) return;
    hydrationScope.current = scope;
    setCatalogPending(true);
    setTierLoadFailed(false);
    setAddonLoadFailed(false);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ev = event as any;

    const images: string[] = [];
    const coverUrl = ev.image || ev.coverImage;
    if (coverUrl) {
      const url = typeof coverUrl === "object" ? coverUrl.url : coverUrl;
      if (url) images.push(url);
    }
    if (Array.isArray(ev.images)) {
      ev.images.forEach((img: any) => {
        const url = typeof img === "object" ? img.url : img;
        if (url && !images.includes(url)) images.push(url);
      });
    }

    const isoDate = ev.fullDate || ev.startDate || ev.date;
    // Reopen the stored instants as wall-clock times in the event's zone, so
    // a 9 PM Pacific event reads 9 PM here whatever zone this browser is in.
    // An event with no recorded zone opens in this browser's zone, which is
    // the zone the old editor showed it in.
    const eventTz = normalizeTimeZone(ev.event_tz ?? ev.eventTz) ?? deviceTimeZone();
    // Video FIRST. This read `ev.flyerImageUrl` only, so opening Edit on an
    // event with a video flyer showed the still (or an empty box) and the
    // editor had no idea a video existed — which is how saving could leave the
    // two columns describing different flyers. Video takes precedence wherever
    // a flyer renders (EventFlyer resolves video -> poster -> generated), so
    // the editor has to load it that way too, with the still kept as the
    // poster/fallback rather than discarded.
    const existingVideoUrl = (ev as any).flyerVideoUrl || (ev as any).videoFlyerUrl || null;
    const existingStillUrl = ev.flyerImageUrl || null;
    const existingFlyerUrl = existingVideoUrl || existingStillUrl;

    s.hydrate({
      hydratedId: id,
      title: ev.title || "",
      description: ev.description || "",
      location: ev.location || "",
      eventTz,
      isHidden: (ev as any).isHidden === true,
      publishAt: publishAtInstantToLocal((ev as any).publishAt, eventTz),
      eventDate: isoDate
        ? zonedIsoToLocalIso(new Date(isoDate).toISOString(), eventTz)
        : new Date().toISOString(),
      endDate: ev.endDate ? zonedIsoToLocalIso(ev.endDate, eventTz) || null : null,
      price: ev.price != null ? String(ev.price) : "",
      maxAttendees: ev.maxAttendees != null ? String(ev.maxAttendees) : "",
      ...eventAttendanceEditFields(ev),
      visibility: ev.visibility || "public",
      dressCode: ev.dressCode || "",
      doorPolicy: ev.doorPolicy || "",
      lineup: Array.isArray(ev.lineup) ? ev.lineup.join(", ") : ev.lineup || "",
      perks: Array.isArray(ev.perks) ? ev.perks.join(", ") : ev.perks || "",
      youtubeVideoUrl: ev.youtubeVideoUrl || "",
      ticketingEnabled: !!ev.ticketingEnabled,
      flyerImage: existingFlyerUrl,
      flyerMediaType: existingVideoUrl ? "video" : "image",
      // The still is the poster when a video owns the primary slot.
      flyerFallbackImage: existingVideoUrl ? existingStillUrl : null,
      eventImages: images,
    });

    const hydrationCurrent = () => screenMounted.current &&
      hydrationScope.current === scope &&
      editAccess.current.id === id && editAccess.current.mayEdit &&
      useEventEditStore.getState().hydratedId === id &&
      getAuthIdFromStore() === hydrationAuthId && getSessionLifecycle().epoch === hydrationEpoch;
    let remainingLoads = 2;
    const catalogLoaded = () => {
      remainingLoads -= 1;
      if (hydrationCurrent() && remainingLoads === 0) setCatalogPending(false);
    };
    // Load ticket tiers
    ticketTypesApi.getByEvent(id, false).then((dbTiers) => {
      if (!hydrationCurrent()) return;
      const activeTiers = dbTiers.filter(
        (t: any) => t.active !== false && t.is_active !== false,
      );
      const tiers: LocalTicketTier[] = activeTiers.map((t: any) => ({
        id: t.id,
        name: t.name || "",
        category: t.category || "admission",
        priceDollars: t.price_cents != null ? String(t.price_cents / 100) : "0",
        quantity: t.quantity_total != null ? String(t.quantity_total) : "100",
        maxPerOrder: t.max_per_user != null ? String(t.max_per_user) : "4",
        tier: (t.tier || "ga") as LocalTicketTier["tier"],
        description: t.description || "",
        isActive: true,
        // Reopened as the wall clock in the event's zone, like the event start.
        saleStart: saleWindowInstantToLocal(t.sale_start, eventTz),
        // v2 tier model — hydrate the jsonb shapes into editor rows.
        tierType: t.tier_type || "ga",
        visibility: t.tier_visibility || "public",
        unlockCode: t.unlock_code || "",
        priceSchedule: (Array.isArray(t.price_schedule) ? t.price_schedule : []).map(
          (p: any) => ({
            effectiveAt: p?.effective_at || "",
            priceDollars: p?.price_cents != null ? String(p.price_cents / 100) : "",
          }),
        ),
        subAllocations: (Array.isArray(t.sub_allocations) ? t.sub_allocations : []).map(
          (b: any) => ({
            quantity: b?.quantity != null ? String(b.quantity) : "",
            priceDollars: b?.price_cents != null ? String(b.price_cents / 100) : "",
          }),
        ),
      }));
      useEventEditStore.setState({
        ticketTiers: tiers,
        originalTierIds: activeTiers.map((t: any) => t.id),
      });
    }).catch((err) => {
      // An unhandled rejection here left the editor showing ZERO tiers for an
      // event that has them — so the obvious move (re-add the tier) writes a
      // duplicate row at the default $0 instead of editing the priced one.
      // Say it failed and keep the section empty-but-explained.
      console.error("[EditEvent] Ticket tier load failed:", err);
      if (hydrationCurrent()) setTierLoadFailed(true);
    }).finally(catalogLoaded);

    // Load the add-on catalog (WS-3) — working copy + diff baseline.
    addonsApi.getByEvent(id).then((dbAddons) => {
      if (!hydrationCurrent()) return;
      useEventEditStore.setState({
        addons: dbAddons.map((a) => addonRecordToDraft(a)),
        originalAddonIds: dbAddons.map((a) => a.id),
      });
    }).catch((err) => {
      console.error("[EditEvent] Add-on load failed:", err);
      if (hydrationCurrent()) setAddonLoadFailed(true);
    }).finally(catalogLoaded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [event, id, mayEdit, currentUser?.id, currentUser?.authId]);

  const isDirty = s.hydratedId === id && s.title.trim().length > 0;
  const saveBarRef = useRef<HTMLDivElement>(null);
  useVisualViewportBottom(saveBarRef, isDirty);
  useDirtyGuard(isDirty);

  // ── Save (mirrors native handleSave: event row + tier CRUD diff) ──
  const saveLock = useRef(false);
  const handleSave = async () => {
    if (!mayEdit || !id || saveLock.current || updateEventMutation.isPending || uploadPct != null || flyerPreparation.isBusy()) return;
    // Read the latest Remove action from Zustand, not a prior render snapshot.
    const s = useEventEditStore.getState();
    if (s.hydratedId !== id || catalogPending || tierLoadFailed || addonLoadFailed) {
      showToast("error", "Catalog not ready", "Reload the existing tickets and add-ons before saving to avoid duplicate or missing items.");
      return;
    }
    if (!s.title.trim()) {
      showToast("error", "Error", "Title is required");
      return;
    }
    const schedule = resolveEventSchedule(s);
    if (schedule.error) {
      s.setDateError(schedule.error);
      showToast("error", "Check the time", schedule.error);
      return;
    }
    const publishError = publishAtError(
      publishAtLocalToInstant(s.publishAt, schedule.eventTz),
      schedule.startIso,
    );
    if (publishError) {
      showToast("error", "Check the go-public time", publishError);
      return;
    }

    const expectedAuthId = getAuthIdFromStore();
    const expectedSessionEpoch = getSessionLifecycle().epoch;
    if (!expectedAuthId || !getSessionLifecycle().ready) {
      showToast("error", "Sign in required", "Wait for sign-in to finish, then try again.");
      return;
    }
    const saving = saveSession.current.begin(
      JSON.stringify([id, expectedAuthId, expectedSessionEpoch]),
      () => screenMounted.current && editAccess.current.id === id && editAccess.current.mayEdit &&
        useEventEditStore.getState().hydratedId === id && getAuthIdFromStore() === expectedAuthId &&
        getSessionLifecycle().epoch === expectedSessionEpoch && getSessionLifecycle().ready,
    );
    saveLock.current = true;
    setUploadPct(0);
    try {
      const expectedAuthToken = await getAuthToken();
      saving.assertCurrent();
      if (!expectedAuthToken) throw new Error("Please sign in again before saving.");
      const allImages = s.eventImages;

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const ev = event as any;

      // The flyer, resolved the same way the create screen resolves it.
      //
      // This used to write `s.flyerImage` straight into `flyerImageUrl`, which
      // was wrong three ways: the picker hands back a `blob:` URL that dies
      // with the tab (the create screen already fixed that once and this one
      // never got it), a VIDEO picked in the editor landed in the STILL
      // column, and `videoFlyerUrl` was never written at all — so an event's
      // video flyer could not be changed or removed, and the two columns
      // could end up describing different flyers.
      const uploadIfLocal = (url: string | null | undefined) =>
        saving.upload(url, async (localUrl) => {
          const up = await uploadToServer(localUrl, "events", (p) => {
            if (saving.current()) setUploadPct(p.percentage);
          }, { expectedAuthToken });
          if (!up.success || !up.url) {
            throw new Error(up.error || "Couldn't upload the flyer. Re-select it and try again.");
          }
          return up.url;
        });

      // Upload owns real progress, cancellation and a bounded network timeout.
      const primaryUrl = await uploadIfLocal(s.flyerImage);
      const posterUrl = await uploadIfLocal(s.flyerFallbackImage);

      // Video ALWAYS takes the hero; the still is its poster and the fallback
      // for static contexts (wallet pass, OG, .ics) that can't play video.
      const isVideoPrimary = s.flyerMediaType === "video" && !!primaryUrl;
      const nextVideoUrl = isVideoPrimary ? primaryUrl ?? null : null;
      const nextStillUrl = isVideoPrimary ? posterUrl ?? null : primaryUrl ?? null;

      const originalVideoUrl = ev?.flyerVideoUrl || ev?.videoFlyerUrl || null;
      const originalFlyerUrl = ev?.flyerImageUrl || null;
      const videoFlyerUrl =
        nextVideoUrl !== originalVideoUrl ? nextVideoUrl : undefined;
      const flyerImageUrl =
        nextStillUrl !== originalFlyerUrl ? nextStillUrl : undefined;

      const updateData: Record<string, unknown> = {
        title: s.title.trim(),
        description: s.description.trim(),
        location: s.location,
        startDate: schedule.startIso,
        endDate: schedule.endIso || undefined,
        eventTz: schedule.eventTz,
        isHidden: s.isHidden,
        showAttendees: s.showAttendees === true,
        showAttendanceCount: s.showAttendanceCount,
        publishAt: publishAtLocalToInstant(s.publishAt, schedule.eventTz),
        price: s.price ? parseFloat(s.price) : 0,
        maxAttendees: s.maxAttendees ? parseInt(s.maxAttendees) : undefined,
        category: s.category || undefined,
        visibility: s.visibility,
        dressCode: s.dressCode || undefined,
        doorPolicy: s.doorPolicy || undefined,
        lineup: s.lineup || undefined,
        perks: s.perks || undefined,
        youtubeVideoUrl: s.youtubeVideoUrl.trim() || null,
        ticketingEnabled: s.ticketingEnabled,
        ...(flyerImageUrl !== undefined ? { flyerImageUrl } : {}),
        ...(videoFlyerUrl !== undefined ? { videoFlyerUrl } : {}),
      };
      if (allImages.length > 0) {
        // Cover + gallery go through the same upload as the flyer. This used
        // to write picker blob: URLs verbatim — cover_image_url ended up as a
        // dead blob:https://… string in the DB, a broken image for everyone.
        const hostedImages: string[] = [];
        for (const url of allImages) {
          const hosted = await uploadIfLocal(url);
          if (hosted) hostedImages.push(hosted);
        }
        updateData.coverImage = hostedImages[0];
        updateData.images = hostedImages.slice(1).map((url) => ({ url }));
      }

      saving.assertCurrent();
      // 1. Event row update — must finish before navigation
      try {
        await withTimeout(
          updateEventMutation.mutateAsync({ eventId: id, updates: updateData, expectedAuthId, expectedSessionEpoch }),
          20000,
          "event-update",
        );
      } catch (err: any) {
        if (!saving.current()) return;
        showToast(
          "error",
          "Save Failed",
          err?.message || "Changes could not be saved. Please try again.",
        );
        return;
      }

      saving.assertCurrent();
      // 2. Ticket tier creates / updates / deactivates
      const tierPromises = s.ticketTiers.map(async (tier, tierIndex) => {
        saving.assertCurrent();
        const priceCents = Math.round(parseFloat(tier.priceDollars || "0") * 100);
        const qty = parseInt(tier.quantity || "100");
        const maxPerUser = parseInt(tier.maxPerOrder || "4");

        // v2 tier model — serialized once, shared by create + update.
        const priceSchedule = scheduleRowsToEntries(tier.priceSchedule);
        const subAllocations = bandRowsToSubAllocations(tier.subAllocations);

        if (!tier.id) {
          const created = await withTimeout(
            ticketTypesApi.create({
              eventId: id,
              name: tier.name || defaultTicketTypeName(tier.category),
              category: tier.category || "admission",
              description: tier.description || undefined,
              priceCents,
              quantityTotal: qty,
              maxPerUser,
              saleStart: saleWindowLocalToInstant(tier.saleStart, schedule.eventTz) ?? undefined,
              tierType: tier.tierType,
              tierVisibility: tier.visibility,
              unlockCode:
                tier.visibility === "locked" ? tier.unlockCode : undefined,
              priceSchedule,
              subAllocations,
            }),
            15000,
            "ticket-type-create",
          );
          if (!created?.id) throw new Error("Ticket creation was not confirmed. Reload before retrying.");
          saving.assertCurrent();
          useEventEditStore.setState((current) => ({
            ticketTiers: current.ticketTiers.map((row, index) => index === tierIndex ? { ...row, id: created.id } : row),
            originalTierIds: Array.from(new Set([...current.originalTierIds, created.id])),
          }));
        } else {
          await withTimeout(
            ticketTypesApi.update(id, tier.id, {
              name: tier.name,
              category: tier.category || "admission",
              description: tier.description || null,
              price_cents: priceCents,
              quantity_total: qty,
              max_per_user: maxPerUser,
              sale_start: saleWindowLocalToInstant(tier.saleStart, schedule.eventTz),
              tier_type: tier.tierType,
              tier_visibility: tier.visibility,
              unlock_code:
                tier.visibility === "locked"
                  ? tier.unlockCode.trim() || null
                  : null,
              price_schedule: priceSchedule,
              sub_allocations: subAllocations,
            }),
            15000,
            "ticket-type-update",
          );
        }
      });

      const currentIds = new Set(
        s.ticketTiers.filter((t) => t.id).map((t) => t.id!),
      );
      const removedIds = s.originalTierIds.filter((tid) => !currentIds.has(tid));
      const deactivatePromises = removedIds.map(async (tid) => {
        saving.assertCurrent();
        await withTimeout(ticketTypesApi.deactivate(id, tid), 15000, "ticket-type-deactivate");
        if (saving.current()) useEventEditStore.setState((current) => ({ originalTierIds: current.originalTierIds.filter((value) => value !== tid) }));
      });

      // Shared web/native catalog saving retains confirmed IDs across partial retries.
      const addonPromise = saveAddonCatalog({
        eventId: id, addons: s.addons, originalIds: s.originalAddonIds,
        assertCurrent: saving.assertCurrent, current: saving.current,
        onCreated: (index, addonId, variants) => useEventEditStore.setState((current) => ({
          addons: current.addons.map((row, i) => {
            if (i !== index) return row;
            let variantIndex = 0;
            return { ...row, dbId: addonId, variants: row.variants.map((variant) => {
              if (!variant.size.trim() && !variant.color.trim()) return variant;
              const persisted = variants?.find((item) => item.sort_order === variantIndex++);
              return persisted ? { ...variant, dbId: persisted.id } : variant;
            }) };
          }),
          originalAddonIds: Array.from(new Set([...current.originalAddonIds, addonId])),
        })),
        onVariantPersisted: (index, variantIndex, persisted) => useEventEditStore.setState((current) => ({
          addons: current.addons.map((row, i) => i === index ? { ...row,
            variants: row.variants.map((variant, vi) => vi === variantIndex ? { ...variant, dbId: persisted.id } : variant),
          } : row),
        })),
        onRemoved: (addonId) => useEventEditStore.setState((current) => ({ originalAddonIds: current.originalAddonIds.filter((value) => value !== addonId) })),
      });

      const outcomes = await Promise.allSettled([
        ...tierPromises, ...deactivatePromises, addonPromise,
      ]);
      try {
        const failed = outcomes.find((outcome) => outcome.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      } catch (err: any) {
        if (!saving.current()) return;
        console.error("[EditEvent] Tier/add-on sync error:", err);
        const uncertain = outcomes.some((outcome) => outcome.status === "rejected" && catalogSaveNeedsReload(outcome.reason));
        if (uncertain) { setTierLoadFailed(true); setAddonLoadFailed(true); }
        showToast(
          "warning",
          "Partial save",
          uncertain ? "Event details saved, but we couldn't confirm all catalog changes. Reopen this editor to check the saved items before trying again." :
          "Event details saved, but some ticket or add-on changes did not apply. Your edits are still here. Check the error and try saving again.",
        );
        await queryClient.invalidateQueries({ queryKey: ["tickets", "types", id] });
        await queryClient.invalidateQueries({ queryKey: ["events"] });
        return;
      }

      saving.assertCurrent();
      await queryClient.invalidateQueries({ queryKey: ["tickets", "types", id] });
      await queryClient.invalidateQueries({ queryKey: ["events"] });
      showToast("success", "Saved", "Event updated successfully");
      // Go to the event, not `router.back()`. Back is wherever you came from,
      // and this screen is reachable by direct URL and from the host menu — so
      // saving could land you on about:blank, having just been told the save
      // worked. The event you edited is the only correct destination.
      if (screenMounted.current) router.push(`/feed/events/${id}`);
    } catch (error: any) {
      if (!saving.current()) return;
      console.error("[EditEvent] Save error:", error);
      showToast("error", "Error", error?.message || "Failed to save changes");
    } finally {
      saveLock.current = false;
      if (screenMounted.current) setUploadPct(null);
    }
  };

  const onCoverPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const urls = files.map((f) => URL.createObjectURL(typedBrowserFile(f)));
    s.setEventImages((prev) => [...prev, ...urls]);
  };

  /**
   * One picker, two slots — video always wins the hero.
   *
   * Picking a video promotes it and keeps whatever still was there as the
   * poster. Picking an image while a video is the hero replaces the POSTER,
   * not the video: a still can never silently demote a video flyer, because
   * every surface that renders a flyer resolves video first. Removing the
   * video is the explicit way to go back to a still, and that promotes the
   * poster rather than leaving the event with no flyer at all.
   */
  const onFlyerPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.currentTarget.value = "";
    if (!file || saveLock.current) return;
    const isVideo = file.type.startsWith("video/") || /\.(mp4|mov|m4v)$/i.test(file.name);
    try {
      let prepared = file;
      if (isVideo) {
        const result = await flyerPreparation.prepare(file);
        if (!result) return;
        prepared = result;
      } else {
        if (!browserFileMime(file).startsWith("image/")) return;
        flyerPreparation.cancel();
      }
      const url = URL.createObjectURL(typedBrowserFile(prepared));
      const current = useEventEditStore.getState();
      if (isVideo) {
        if (current.flyerImage && current.flyerMediaType === "image" && !current.flyerFallbackImage) {
          current.setFlyerFallbackImage(current.flyerImage);
        }
        current.setFlyerImage(url);
        current.setFlyerMediaType("video");
      } else if (current.flyerMediaType === "video" && current.flyerImage) {
        current.setFlyerFallbackImage(url);
      } else {
        current.setFlyerImage(url);
        current.setFlyerMediaType("image");
      }
      if (prepared !== file) {
        showToast("success", "Video ready", `${(prepared.size / (1024 * 1024)).toFixed(1)}MB, original resolution. Review the preview before saving.`);
      }
    } catch (error) {
      showToast("error", "Couldn't prepare video", error instanceof Error ? error.message : "Please try an MP4 under 50MB.");
    }
  };

  if (isLoading || (isAuthenticated && editRole.isPending && !editRole.isPaused) ||
    (mayEdit && event && s.hydratedId !== id)) {
    return (
      <div data-dvnt-event-editor="" className="min-h-[100dvh] bg-[#06070d] text-white flex items-center justify-center">
        <span className="text-sm text-white/50">Loading event…</span>
      </div>
    );
  }

  if (!mayEdit || !event) {
    return (
      <div data-dvnt-event-editor="" className="min-h-[100dvh] bg-[#06070d] text-white flex flex-col items-center justify-center gap-3 px-6">
        <span className="text-sm text-white/60 text-center">
          {editRole.isPaused || (editRole.isError && editRole.errorStatus !== 403 && editRole.errorStatus !== 401)
            ? "We couldn't verify editing access. Check your connection and retry."
            : "You don't have permission to edit this event. Only its host and accepted co-hosts or editors can make changes."}
        </span>
        {(editRole.isPaused || editRole.isError) && (
          <button onClick={() => void editRole.refetch()} className="px-4 h-10 rounded-xl bg-white/8 text-sm font-semibold">
            Retry
          </button>
        )}
        <button
          onClick={() => router.back()}
          className="px-4 h-10 rounded-xl bg-white/8 text-sm font-semibold"
        >
          Go back
        </button>
      </div>
    );
  }

  return (
    <div data-dvnt-event-editor="" className="min-h-[100dvh] bg-[#06070d] text-white">
      {/* Sticky header */}
      <div
        className="sticky top-0 z-20 flex items-center justify-between px-4 py-3 border-b border-white/8 bg-[#06070d]/85 backdrop-blur"
        style={{ paddingTop: "calc(env(safe-area-inset-top) + 12px)" }}
      >
        <button
          onClick={() => router.back()}
          className="text-[16px] text-white/80 active:opacity-60"
        >
          Cancel
        </button>
        <h1 className="text-[17px] font-semibold">Edit Event</h1>
        <button
          onClick={handleSave}
          // Uploads run BEFORE the mutation starts, so isPending alone left
          // Done tappable for the whole upload — a second tap re-uploads.
          disabled={catalogPending || tierLoadFailed || addonLoadFailed || updateEventMutation.isPending || uploadPct != null || flyerPreparation.isPreparing}
          className="text-[16px] font-semibold text-[#3FDCFF] disabled:text-white/40"
        >
          {uploadPct != null || updateEventMutation.isPending ? "Saving…" : "Done"}
        </button>
      </div>

      <div inert={uploadPct != null || updateEventMutation.isPending} className="mx-auto w-full max-w-2xl px-4 pb-32 pt-4 flex flex-col gap-4">
        {(catalogPending || tierLoadFailed || addonLoadFailed) && <p role="status" className="text-amber-300">{catalogPending ? "Loading existing tickets and add-ons…" : "Tickets or add-ons could not load. Reload this editor before saving."}</p>}
        {uploadPct != null && (
          <div role="status" className="rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-sm text-white/70">
            Uploading event media…
            <progress aria-label="Event media upload" value={uploadPct || undefined} max={100} className="mt-2 block h-1 w-full accent-[#3FDCFF]" />
          </div>
        )}
        {/* Cover / images — rounded square */}
        <Section title="Event Images">
          <div className="flex flex-wrap gap-3">
            {s.eventImages.map((uri, index) => (
              <div key={`img-${index}`} className="relative w-24 h-24">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={uri}
                  alt=""
                  className="w-24 h-24 rounded-xl object-cover bg-white/8"
                />
                <button
                  onClick={() =>
                    s.setEventImages((prev) => prev.filter((_, i) => i !== index))
                  }
                  className="absolute -top-2 -right-2 w-6 h-6 rounded-lg bg-red-500 flex items-center justify-center"
                >
                  <X size={12} color="#fff" />
                </button>
                {index === 0 ? (
                  <span className="absolute bottom-1 left-1 bg-black/60 px-1.5 py-0.5 rounded text-[10px]">
                    Cover
                  </span>
                ) : null}
              </div>
            ))}
            {s.eventImages.length < 4 ? (
              <button
                onClick={() => coverRef.current?.click()}
                className="w-24 h-24 rounded-xl border-2 border-dashed border-white/20 flex flex-col items-center justify-center gap-1 text-white/50"
              >
                <ImagePlus size={20} />
                <span className="text-[11px]">Add</span>
              </button>
            ) : null}
            <input
              ref={coverRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={onCoverPick}
            />
          </div>
        </Section>

        {/* Flyer — 9:16 portrait, image or video */}
        <Section title="Flyer (Optional)">
              <p className="mb-2 text-xs text-white/55">Large videos are prepared on this device to fit the 50MB upload limit. Original resolution is kept; review the preview for quality.</p>
              {flyerPreparation.isPreparing ? (
                <div className="mb-3 flex items-center gap-3 text-sm text-white/75">
                  <span role="status" aria-live="polite">Preparing video… {flyerPreparation.progress ?? 0}%</span>
                  <button type="button" className="underline" onClick={flyerPreparation.cancel}>Cancel</button>
                </div>
              ) : null}
          <p className="text-xs text-white/45 -mt-1">
            {EVENT_FLYER_GUIDANCE}
          </p>
          {s.flyerImage ? (
            <div
              className="relative rounded-2xl overflow-hidden bg-white/[0.04]"
              style={{ width: "60%", aspectRatio: EVENT_FLYER_ASPECT }}
            >
              {s.flyerMediaType === "video" ? (
                <video
                  src={s.flyerImage}
                  className="w-full h-full object-contain"
                  autoPlay
                  loop
                  muted
                  playsInline
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={s.flyerImage}
                  alt=""
                  className="w-full h-full object-contain"
                />
              )}
              <button
                onClick={() => {
                  flyerPreparation.cancel();
                  // Removing a video promotes its poster, so the event keeps a
                  // flyer instead of dropping to the generated fallback.
                  if (s.flyerMediaType === "video" && s.flyerFallbackImage) {
                    s.setFlyerImage(s.flyerFallbackImage);
                    s.setFlyerFallbackImage(null);
                  } else {
                    s.setFlyerImage(null);
                  }
                  s.setFlyerMediaType("image");
                }}
                className="absolute top-2 right-2 w-7 h-7 rounded-lg bg-black/60 flex items-center justify-center"
              >
                <X size={16} color="#fff" />
              </button>
              <span className="absolute bottom-2 left-2 bg-amber-500/90 px-2 py-1 rounded-lg text-xs font-medium">
                {s.flyerMediaType === "video" ? "Video Flyer" : "Flyer"}
              </span>
            </div>
          ) : (
            <button
              onClick={() => flyerRef.current?.click()}
              className="flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-white/20 text-white/50"
              style={{ width: "60%", aspectRatio: EVENT_FLYER_ASPECT }}
            >
              <Plus size={24} />
              <span className="text-xs font-medium">Add Flyer</span>
              <span className="text-[10px] text-white/40">Photo or video ad</span>
            </button>
          )}
          <input
            ref={flyerRef}
            type="file"
            accept="image/*,video/*"
            hidden
            onChange={onFlyerPick}
          />
        </Section>

        {/* Details */}
        <Section title="Details">
          <FormField label="Title" required>
            <input
              className={inputCls}
              placeholder="Event title"
              maxLength={100}
              value={s.title}
              onChange={(e) => s.setTitle(e.target.value)}
            />
          </FormField>
          <FormField label="Description">
            <textarea
              className={`${inputCls} h-28 py-2.5 resize-none`}
              placeholder="Describe your event…"
              maxLength={2000}
              value={s.description}
              onChange={(e) => s.setDescription(e.target.value)}
            />
          </FormField>
          <FormField label="Location">
            <input
              className={inputCls}
              placeholder="Venue / address"
              value={s.location}
              onChange={(e) => s.setLocation(e.target.value)}
            />
          </FormField>
        </Section>

        {/* When */}
        <Section title="When">
          <FormField label="Starts">
            <input
              type="datetime-local"
              className={inputCls}
              value={toLocalInput(s.eventDate)}
              onChange={(e) => s.setEventDate(fromLocalInput(e.target.value))}
            />
          </FormField>
          <FormField label="Ends (optional)" error={s.dateError ?? undefined}>
            <input
              type="datetime-local"
              className={inputCls}
              value={toLocalInput(s.endDate)}
              onChange={(e) =>
                s.setEndDate(e.target.value ? fromLocalInput(e.target.value) : null)
              }
            />
          </FormField>
          {s.endDate ? (
            <button
              onClick={() => s.setEndDate(null)}
              className="self-start text-xs text-red-400"
            >
              Clear end date
            </button>
          ) : null}
          <EventZonePickerWeb
            value={s.eventTz}
            onChange={s.setEventTz}
            at={resolveEventSchedule(s).startIso}
          />
        </Section>

        {/* Pricing & Visibility */}
        <Section title="Pricing & Visibility">
          <FormField label="Price">
            <div className="flex items-center gap-2 bg-white/[0.05] border border-white/12 rounded-xl px-3 h-11">
              <DollarSign size={18} className="text-white/40 shrink-0" />
              <input
                className="flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 outline-none"
                inputMode="decimal"
                placeholder="0 (free)"
                value={s.price}
                onChange={(e) => s.setPrice(e.target.value)}
              />
            </div>
          </FormField>
          <FormField label="Capacity">
            <div className="flex items-center gap-2 bg-white/[0.05] border border-white/12 rounded-xl px-3 h-11">
              <Users size={18} className="text-white/40 shrink-0" />
              <input
                className="flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 outline-none"
                inputMode="numeric"
                placeholder="Max attendees"
                value={s.maxAttendees}
                onChange={(e) => s.setMaxAttendees(e.target.value)}
              />
            </div>
          </FormField>
          <FormField label="Event Type">
            <select aria-label="Event Type" className="w-full bg-[#15151c] border border-white/12 rounded-xl px-3 h-11 text-white"
              value={s.category} onChange={(e) => s.setCategory(e.target.value)}>
              <option value="" disabled>Pick an event type</option>
              {eventTypeOptions(s.category).map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </FormField>
          <FormField label="Visibility">
            <div className="flex gap-2" role="radiogroup" aria-label="Visibility">
              {EVENT_VISIBILITY_OPTIONS.map((o) => {
                const selected = s.visibility === o.value;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={`${o.label}. ${o.summary}.`}
                    aria-describedby={
                      selected ? "event-visibility-help" : undefined
                    }
                    onClick={() => s.setVisibility(o.value)}
                    className={`flex-1 h-9 rounded-xl text-sm font-medium ${
                      selected
                        ? "bg-[#3FDCFF] text-black"
                        : "bg-white/8 text-white/70"
                    }`}
                  >
                    {o.label}
                  </button>
                );
              })}
            </div>
            <p
              id="event-visibility-help"
              aria-live="polite"
              className="mt-2 text-[12px] leading-[17px] text-white/55 rounded-xl bg-white/[0.04] border border-white/[0.06] p-3"
            >
              <strong className="text-white">
                {eventVisibilityCopy(s.visibility).label} ·{" "}
              </strong>
              {eventVisibilityCopy(s.visibility).helper}
            </p>
          </FormField>
          {s.lynkRoomId ? <div className="mb-4"><EventLynkSetup enabled linked /></div> : null}
          <EventAttendanceCountField eventType={s.category} lynkRoomId={s.lynkRoomId} showAttendanceCount={s.showAttendanceCount} onChange={s.setShowAttendanceCount} />
          <EventAttendanceField
            eventType={s.category}
            lynkRoomId={s.lynkRoomId}
            showAttendees={s.showAttendees}
            onChange={s.setShowAttendees}
          />
          <div className="mb-4">
            <EventPublicationFieldWeb
              isHidden={s.isHidden}
              onHiddenChange={s.setIsHidden}
              publishAt={s.publishAt}
              onPublishAtChange={s.setPublishAt}
              eventTz={s.eventTz}
              error={(() => {
                const sched = resolveEventSchedule(s);
                return publishAtError(
                  publishAtLocalToInstant(s.publishAt, sched.eventTz),
                  sched.startIso,
                );
              })()}
            />
          </div>
          {/* Private only. A link-only event lets anyone holding the URL in, so
              a guest list there would grant a permission everyone already has
              while implying a restriction. */}
          {showsGuestList(s.visibility) ? (
            <FormField label="Guest list">
              <GuestListField eventId={Number(id)} />
            </FormField>
          ) : null}
        </Section>

        {/* Ticketing toggle */}
        <Section title="Tickets">
          <label className="flex items-start justify-between gap-3">
            <span className="flex flex-col">
              <span className="text-[15px] font-semibold text-white">
                Sell tickets for this event
              </span>
              <span className="text-xs text-white/50 mt-0.5 leading-4">
                Turn this on to charge for entry, add VIP, or sell paid add-ons
                like coat check, drink tokens, or bottle service.
              </span>
            </span>
            <input
              type="checkbox"
              className="mt-1 shrink-0"
              checked={s.ticketingEnabled}
              onChange={(e) => s.setTicketingEnabled(e.target.checked)}
            />
          </label>

          {s.ticketingEnabled && s.isHidden ? (
            <p className="text-xs text-white/60" data-testid="ticket-audience">
              Hidden event. Only organizers, invited accounts, and admission
              ticket holders can open it. A link alone does not give access.
            </p>
          ) : null}
          {s.ticketingEnabled ? (
            <div className="flex flex-col gap-3 mt-1">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-white">
                  Ticket Tiers
                </span>
                <button
                  disabled={catalogPending || tierLoadFailed}
                  onClick={() => s.addTier()}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#8A40CF]/15 border border-[#8A40CF]/30 text-[#8A40CF] text-[13px] font-semibold"
                >
                  <Plus size={14} /> Add Tier
                </button>
              </div>

              {s.ticketTiers.length === 0 ? (
                tierLoadFailed ? (
                  <p className="text-center text-[13px] text-[#f59e0b] py-4">
                    Couldn&apos;t load this event&apos;s existing tiers. Reload
                    before editing them — adding a tier now would create a
                    duplicate.
                  </p>
                ) : (
                  <p className="text-center text-[13px] text-white/50 py-4">
                    No ticket tiers yet. Tap &quot;Add Tier&quot; to create one.
                  </p>
                )
              ) : null}

              {s.ticketTiers.map((tier, idx) => (
                <TierCard key={idx} tier={tier} idx={idx} />
              ))}
            </div>
          ) : null}
        </Section>

        {/* Add-on catalog (WS-3) — coat check, merch (size × color), drinks,
            skip-line… Sold with or without a ticket; per-tier gating uses the
            event's own tiers. */}
        <Section id="ticket-addons" title="Ticket add-ons">
          <p className="text-xs text-white/45 -mt-1">
            To sell an extra with admission, choose Per ticket, then select the
            admission tier under Who can buy it. Already-sold add-ons can&apos;t
            be deleted. Set their status to Ended to retire them.
          </p>
          {!catalogPending && !addonLoadFailed && <AddonsEditor
            addons={s.addons}
            onChange={s.setAddons}
            tierOptions={s.ticketTiers
              .filter((tier) => tier.id)
              .map((tier) => ({ id: tier.id!, name: tier.name }))}
          />}
        </Section>

        {canManageStaff(editRole.role) && <EventFollowupSettings eventId={Number(id)} />}

        {canManageStaff(editRole.role) && <EventPrivateFeedbackSettings key={`${id}:${feedbackViewer}`} eventId={String(id)} viewer={feedbackViewer} />}

        {/* More details */}
        <Section title="More Details">
          <FormField label="YouTube Video URL">
            <div className="flex items-center gap-2 bg-white/[0.05] border border-white/12 rounded-xl px-3 h-11">
              <Video size={18} className="text-white/40 shrink-0" />
              <input
                className="flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 outline-none"
                autoCapitalize="none"
                placeholder="https://youtube.com/watch?v=…"
                value={s.youtubeVideoUrl}
                onChange={(e) => s.setYoutubeVideoUrl(e.target.value)}
              />
            </div>
          </FormField>
          <FormField label="Dress Code">
            <input
              className={inputCls}
              maxLength={200}
              placeholder="e.g. Smart casual — No sneakers"
              value={s.dressCode}
              onChange={(e) => s.setDressCode(e.target.value)}
            />
          </FormField>
          <FormField label="Door Policy">
            <input
              className={inputCls}
              maxLength={200}
              placeholder="e.g. 21+ with valid ID"
              value={s.doorPolicy}
              onChange={(e) => s.setDoorPolicy(e.target.value)}
            />
          </FormField>
          <FormField label="Lineup / Performers">
            <textarea
              className={`${inputCls} h-20 py-2.5 resize-none`}
              maxLength={1000}
              placeholder="DJ sets, performers, speakers…"
              value={s.lineup}
              onChange={(e) => s.setLineup(e.target.value)}
            />
          </FormField>
          <FormField label="What's Included">
            <textarea
              className={`${inputCls} h-20 py-2.5 resize-none`}
              maxLength={1000}
              placeholder="Complimentary drinks, VIP access…"
              value={s.perks}
              onChange={(e) => s.setPerks(e.target.value)}
            />
          </FormField>
        </Section>
      </div>

      <StickySaveBar
        viewportRef={saveBarRef}
        style={{
          top: "calc(var(--dvnt-visible-bottom, 100dvh) - var(--dvnt-tabbar-overlay-clearance, 0px) - env(safe-area-inset-bottom, 0px))",
          bottom: "auto",
          transform: "translateY(-100%)",
          paddingBottom: 12,
        }}
        visible={isDirty}
        onSave={handleSave}
        onCancel={() => router.back()}
        saving={catalogPending || tierLoadFailed || addonLoadFailed || uploadPct != null || updateEventMutation.isPending}
      />
    </div>
  );
}

function TierCard({ tier, idx }: { tier: LocalTicketTier; idx: number }) {
  const updateTier = useEventEditStore((st) => st.updateTier);
  const eventTz = useEventEditStore((st) => st.eventTz);
  const removeTier = useEventEditStore((st) => st.removeTier);
  const borderColor = `${tierLevelColor[tier.tier] ?? "#34A2DF"}4D`;
  const activeCat = TICKET_TYPE_CATEGORIES.find(
    (c) => c.value === (tier.category || "admission"),
  );
  const scheduledStandalone = tier.category === "product"
    ? saleWindowLabel(tier.saleStart, eventTz)
    : "";

  return (
    <div
      className="rounded-2xl bg-white/[0.04] p-4 border"
      style={{ borderColor }}
    >
      {/* Admission styles do not classify separately sold services/products. */}
      {isAdmissionCategory(tier.category) ? <div className="flex flex-wrap gap-1.5 mb-3">
        {TIER_LEVELS.map((lvl) => {
          const selected = tier.tier === lvl;
          return (
            <button
              key={lvl}
              onClick={() => updateTier(idx, { tier: lvl })}
              className="flex-1 py-1.5 rounded-lg text-[11px] font-semibold uppercase border"
              style={{
                backgroundColor: selected ? tierLevelColor[lvl] : "transparent",
                borderColor: selected ? "transparent" : "rgba(255,255,255,0.12)",
                color: selected ? "#fff" : "rgba(255,255,255,0.5)",
              }}
            >
              {lvl}
            </button>
          );
        })}
      </div> : null}

      {/* Category selector */}
      <div className="flex flex-wrap gap-1.5 mb-2" role="group" aria-label="Ticket category">
        {TICKET_TYPE_CATEGORIES.map((option) => {
          const selected = (tier.category || "admission") === option.value;
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => updateTier(idx, { category: option.value })}
              aria-pressed={selected}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold border ${
                selected
                  ? "bg-[#3FDCFF] text-black border-transparent"
                  : "text-white/50 border-white/12"
              }`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
      {activeCat ? (
        <p className="text-[11px] leading-[15px] text-white/50 mb-2.5">
          {activeCat.hint}{!isAdmissionCategory(tier.category) ? (
            <> <a href="#ticket-addons" className="text-[#3FDCFF] underline">Open Ticket add-ons</a></>
          ) : null}
        </p>
      ) : null}

      {/* Name */}
      <input
        className="w-full bg-transparent text-[15px] font-semibold text-white placeholder:text-white/40 outline-none border-b border-white/12 pb-1 mb-2.5"
        placeholder="Tier name"
        value={tier.name}
        onChange={(e) => updateTier(idx, { name: e.target.value })}
      />
      {scheduledStandalone ? (
        <p id={`tier-sale-start-${idx}`} className="mb-2.5 text-xs font-medium text-white/75">
          Opens {scheduledStandalone}
        </p>
      ) : null}

      {/* Price / Quantity / Max-per-order */}
      <div className="grid grid-cols-3 gap-2.5 mb-2.5">
        <div>
          <span className="block text-[11px] text-white/50 mb-1">Price ($)</span>
          <input
            className="w-full bg-white/[0.05] rounded-lg px-2.5 py-1.5 text-[15px] font-semibold text-white outline-none disabled:text-white/40"
            inputMode="decimal"
            placeholder="0"
            disabled={isAdmissionCategory(tier.category) && tier.tier === "free"}
            value={tier.priceDollars}
            onChange={(e) => updateTier(idx, { priceDollars: e.target.value })}
          />
        </div>
        <div>
          <span className="block text-[11px] text-white/50 mb-1">Quantity</span>
          <input
            className="w-full bg-white/[0.05] rounded-lg px-2.5 py-1.5 text-[15px] font-semibold text-white outline-none"
            inputMode="numeric"
            placeholder="100"
            value={tier.quantity}
            onChange={(e) => updateTier(idx, { quantity: e.target.value })}
          />
        </div>
        <div>
          {/* This is `max_per_user` — a lifetime cap per PERSON across all their
              orders, not a per-order limit. The create screen already calls it
              "Max tickets per person"; this one said "Max/Order", so setting 1
              here reads as "one per order" and actually means "one ever". On
              a live event that silently refuses every returning claimer with
              "Already at the maximum 1 tickets for this email". */}
          <span className="block text-[11px] text-white/50 mb-1">
            Max per person
          </span>
          <input
            className="w-full bg-white/[0.05] rounded-lg px-2.5 py-1.5 text-[15px] font-semibold text-white outline-none"
            inputMode="numeric"
            placeholder="4"
            aria-describedby={`max-per-person-${idx}`}
            value={tier.maxPerOrder}
            onChange={(e) => updateTier(idx, { maxPerOrder: e.target.value })}
          />
        </div>
      </div>

      {/* Description */}
      <input
        className="w-full bg-transparent text-[13px] text-white placeholder:text-white/40 outline-none border-b border-white/12 pb-1 mb-2.5"
        placeholder="Perks description (optional)"
        value={tier.description}
        onChange={(e) => updateTier(idx, { description: e.target.value })}
      />

      {/* Sale start */}
      <div className="flex items-center gap-2.5 bg-white/[0.05] rounded-lg px-2.5 py-2 mb-2.5">
        <Calendar size={14} className="text-white/40 shrink-0" />
        <div className="flex-1 min-w-0">
          <span className="block text-[10px] font-bold tracking-[1.2px] text-white/50">
            SALE STARTS
          </span>
          <input
            type="datetime-local"
            aria-label="Sale starts"
            aria-describedby={scheduledStandalone ? `tier-sale-start-${idx}` : undefined}
            className="bg-transparent text-[14px] font-semibold text-white outline-none w-full"
            value={toLocalInput(tier.saleStart || null)}
            onChange={(e) =>
              updateTier(idx, {
                saleStart: e.target.value ? fromLocalInput(e.target.value) : "",
              })
            }
          />
          {!scheduledStandalone ? (
            <span className="block text-[11px] text-white/40">
              {tier.saleStart
                ? saleWindowLabel(tier.saleStart, eventTz)
                : "In the event's time zone"}
            </span>
          ) : null}
        </div>
        {tier.saleStart ? (
          <button
            onClick={() => updateTier(idx, { saleStart: "" })}
            className="text-[12px] font-bold text-[#8A40CF]"
          >
            Clear
          </button>
        ) : null}
      </div>

      {/* Tier type — v2 enum (GA / VIP / Early Bird / Table / Group). */}
      {isAdmissionCategory(tier.category) ? <>
      <span className="block text-[11px] text-white/50 mb-1">Admission tier type</span>
      <div className="flex flex-wrap gap-1.5 mb-2.5">
        {TIER_TYPE_OPTIONS.map((o) => {
          const selected = (tier.tierType || "ga") === o.value;
          return (
            <button
              key={o.value}
              onClick={() => updateTier(idx, { tierType: o.value })}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-semibold uppercase border ${
                selected
                  ? "bg-white text-black border-transparent"
                  : "text-white/50 border-white/12"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      </> : null}

      {/* Visibility — public / hidden / locked (+ unlock code). */}
      <span className="block text-[11px] text-white/50 mb-1">Visibility</span>
      <div className="flex flex-wrap gap-1.5 mb-1">
        {TIER_VISIBILITY_OPTIONS.map((o) => {
          const selected = (tier.visibility || "public") === o.value;
          return (
            <button
              key={o.value}
              onClick={() => updateTier(idx, { visibility: o.value })}
              className={`flex-1 py-1.5 rounded-lg text-[11px] font-bold border ${
                selected
                  ? "bg-[#3FDCFF] text-black border-transparent"
                  : "text-white/50 border-white/12"
              }`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
      <p className="text-[11px] leading-[15px] text-white/50 mb-2">
        {
          TIER_VISIBILITY_OPTIONS.find(
            (o) => o.value === (tier.visibility || "public"),
          )?.hint
        }
      </p>
      {tier.visibility === "locked" ? (
        <input
          className="w-full bg-white/[0.05] rounded-lg px-2.5 py-2 font-mono text-[13px] uppercase tracking-widest text-white outline-none mb-2.5 placeholder:normal-case placeholder:tracking-normal placeholder:font-sans placeholder:text-white/40"
          placeholder="Unlock code (e.g. FRIENDS25)"
          value={tier.unlockCode}
          onChange={(e) =>
            updateTier(idx, { unlockCode: e.target.value.toUpperCase() })
          }
        />
      ) : null}

      {/* Early-bird pricing — writes ticket_types.price_schedule +
          sub_allocations exactly as the SQL resolver reads them. */}
      <span className="block text-[10px] font-bold tracking-[1.2px] text-[#F5C518] mb-1.5">
        EARLY-BIRD PRICING
      </span>
      {tier.priceSchedule.map((row, ri) => (
        <div key={`sched-${ri}`} className="flex items-center gap-2 mb-1.5">
          <span className="text-[11px] text-white/50 shrink-0">From</span>
          <input
            type="datetime-local"
            className="flex-1 min-w-0 bg-white/[0.05] rounded-lg px-2 py-1.5 text-[12px] text-white outline-none"
            value={row.effectiveAt ? toLocalInput(row.effectiveAt) : ""}
            onChange={(e) =>
              updateTier(idx, {
                priceSchedule: tier.priceSchedule.map((r, i) =>
                  i === ri
                    ? {
                        ...r,
                        effectiveAt: e.target.value
                          ? fromLocalInput(e.target.value)
                          : "",
                      }
                    : r,
                ),
              })
            }
          />
          <span className="text-[11px] text-white/50 shrink-0">price $</span>
          <input
            className="w-20 bg-white/[0.05] rounded-lg px-2 py-1.5 font-mono text-[12px] text-white outline-none"
            inputMode="decimal"
            placeholder="0.00"
            value={row.priceDollars}
            onChange={(e) =>
              updateTier(idx, {
                priceSchedule: tier.priceSchedule.map((r, i) =>
                  i === ri ? { ...r, priceDollars: e.target.value } : r,
                ),
              })
            }
          />
          <button
            aria-label="Remove price change"
            onClick={() =>
              updateTier(idx, {
                priceSchedule: tier.priceSchedule.filter((_, i) => i !== ri),
              })
            }
            className="text-white/40 hover:text-white/80"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {tier.subAllocations.map((row, ri) => (
        <div key={`band-${ri}`} className="flex items-center gap-2 mb-1.5">
          <span className="text-[11px] text-white/50 shrink-0">First</span>
          <input
            className="w-16 bg-white/[0.05] rounded-lg px-2 py-1.5 font-mono text-[12px] text-white outline-none"
            inputMode="numeric"
            placeholder="N"
            value={row.quantity}
            onChange={(e) =>
              updateTier(idx, {
                subAllocations: tier.subAllocations.map((r, i) =>
                  i === ri ? { ...r, quantity: e.target.value } : r,
                ),
              })
            }
          />
          <span className="text-[11px] text-white/50 shrink-0">tickets at $</span>
          <input
            className="w-20 bg-white/[0.05] rounded-lg px-2 py-1.5 font-mono text-[12px] text-white outline-none"
            inputMode="decimal"
            placeholder="0.00"
            value={row.priceDollars}
            onChange={(e) =>
              updateTier(idx, {
                subAllocations: tier.subAllocations.map((r, i) =>
                  i === ri ? { ...r, priceDollars: e.target.value } : r,
                ),
              })
            }
          />
          <button
            aria-label="Remove quantity band"
            onClick={() =>
              updateTier(idx, {
                subAllocations: tier.subAllocations.filter((_, i) => i !== ri),
              })
            }
            className="text-white/40 hover:text-white/80"
          >
            <X size={13} />
          </button>
        </div>
      ))}
      <div className="flex gap-3 mb-2.5">
        <button
          onClick={() =>
            updateTier(idx, {
              priceSchedule: [
                ...tier.priceSchedule,
                { effectiveAt: "", priceDollars: "" },
              ],
            })
          }
          className="text-[11px] font-semibold text-white/60 hover:text-white"
        >
          + Price goes up at a date
        </button>
        <button
          onClick={() =>
            updateTier(idx, {
              subAllocations: [
                ...tier.subAllocations,
                { quantity: "", priceDollars: "" },
              ],
            })
          }
          className="text-[11px] font-semibold text-white/60 hover:text-white"
        >
          + First N tickets cheaper
        </button>
      </div>
      {tier.priceSchedule.length > 0 && tier.subAllocations.length > 0 ? (
        <p className="text-[11px] text-white/40 mb-2.5">
          Date-based changes win over quantity bands when both apply.
        </p>
      ) : null}

      {/* Remove */}
      <button
        onClick={() => removeTier(idx)}
        className="flex items-center gap-1 text-[12px] text-red-500"
      >
        <X size={14} /> Remove tier
      </button>
    </div>
  );
}

export default EventEditScreen;

function toLocalInput(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}
function fromLocalInput(v: string): string {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

// ── GuestListField ──────────────────────────────────────────────────────────
// The guest list of an event that already exists, so every change writes
// straight through — no Save needed, and the Save bar stays about the event's
// own fields. Create stages guests instead and writes them after publish.
//
// A guest is not a co-organizer: a co-organizer manages the event, a guest can
// see it and attend it. Both are host-authorized server-side.
//
// ponytail: usernames only. `event-invite-guests` accepts an email and
// `can_view_event` honours it once an account verifies that address, but the
// invitee needs a claim screen to land on after signup and that does not exist
// yet. Shipping the field without it would send mail nobody could act on.
function GuestListField({ eventId }: { eventId: number }) {
  const guests = useEventGuestStore((st) => st.guests);
  const loading = useEventGuestStore((st) => st.loading);
  const pending = useEventGuestStore((st) => st.pending);
  const error = useEventGuestStore((st) => st.error);
  const search = useEventGuestStore((st) => st.search);
  const setSearch = useEventGuestStore((st) => st.setSearch);
  const results = useEventGuestStore((st) => st.results);
  const setResults = useEventGuestStore((st) => st.setResults);
  const searchUsers = useEventGuestStore((st) => st.searchUsers);
  const load = useEventGuestStore((st) => st.load);
  const invite = useEventGuestStore((st) => st.invite);
  const revoke = useEventGuestStore((st) => st.revoke);
  const reset = useEventGuestStore((st) => st.reset);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!Number.isFinite(eventId) || eventId <= 0) return;
    load(eventId);
    return () => reset();
  }, [eventId, load, reset]);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (search.trim().length < 2) {
      setResults([]);
      return;
    }
    debounceRef.current = setTimeout(() => searchUsers(search), 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [search, searchUsers, setResults]);

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <div className="flex items-center gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-3 h-11">
          <Search size={16} className="text-white/40 shrink-0" />
          <input
            className="flex-1 bg-transparent text-[15px] text-white placeholder:text-white/40 outline-none"
            value={search}
            placeholder="Search by name or username"
            aria-label="Search for a guest by name or username"
            onChange={(e) => setSearch(e.target.value)}
          />
          {search.length > 0 ? (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setResults([]);
              }}
              className="text-white/40 hover:text-white/80"
              aria-label="Clear"
            >
              <X size={14} />
            </button>
          ) : null}
        </div>
        {results.length > 0 ? (
          <div className="absolute left-0 right-0 mt-1 z-10 max-h-56 overflow-auto rounded-xl border border-white/12 bg-[#0E1320] shadow-xl">
            {results
              .filter((u) => !guests.some((g) => g.username === u.username))
              .map((u) => (
                <button
                  key={u.id}
                  type="button"
                  disabled={pending === u.username}
                  onClick={() => invite(u.username)}
                  className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-white/5 disabled:opacity-50"
                >
                  {u.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={u.avatar}
                      alt=""
                      className="h-7 w-7 rounded-full object-cover"
                    />
                  ) : (
                    <div className="h-7 w-7 rounded-full bg-white/10" />
                  )}
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm text-white">
                      {u.name || u.username}
                    </span>
                    <span className="truncate text-xs text-white/50">
                      @{u.username}
                    </span>
                  </span>
                  {pending === u.username ? (
                    <span className="text-xs text-white/50">Adding…</span>
                  ) : (
                    <UserPlus size={14} className="text-[#3FDCFF]" />
                  )}
                </button>
              ))}
          </div>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="text-xs text-[#FF8A8A]">
          {error}
        </p>
      ) : null}

      {loading ? (
        <p className="text-xs text-white/45">Loading the guest list…</p>
      ) : guests.length > 0 ? (
        <>
          <div className="flex flex-wrap gap-2">
            {guests.map((g) => {
              // ponytail: handle, not name. An already-invited guest comes
              // back from `event-invite-guests` list, which resolves only
              // username and avatar — a name here needs that edge function to
              // select it too, and a deploy. The search rows above do show
              // names, which is where someone is choosing between people.
              const label = g.username ? `@${g.username}` : (g.email ?? "Guest");
              return (
                <span
                  key={g.id}
                  className="inline-flex items-center gap-1.5 rounded-full bg-white/10 py-1 pl-1 pr-2.5 text-xs font-medium text-white"
                >
                  {g.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={g.avatar}
                      alt=""
                      className="h-5 w-5 rounded-full object-cover"
                    />
                  ) : (
                    <span className="h-5 w-5 rounded-full bg-white/15" />
                  )}
                  {label}
                  <button
                    type="button"
                    disabled={pending === (g.username ?? g.email)}
                    onClick={() => revoke(g)}
                    aria-label={`Remove ${label} from the guest list`}
                    className="text-white/60 hover:text-white disabled:opacity-40"
                  >
                    <X size={12} />
                  </button>
                </span>
              );
            })}
          </div>
          <p className="text-xs text-white/45">
            {guests.length} {guests.length === 1 ? "guest" : "guests"} · added and
            removed right away. Guests can see and attend this event. They
            can&apos;t edit it — that&apos;s a co-organizer.
          </p>
        </>
      ) : (
        <p className="text-xs text-white/45">
          Nobody can find a private event, so add the people you want there.
          Guests can see and attend it; they can&apos;t edit it or see the
          dashboard.
        </p>
      )}
    </div>
  );
}
