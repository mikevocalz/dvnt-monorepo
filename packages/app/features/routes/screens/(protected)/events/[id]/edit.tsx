import { Spinner } from "@nyc-tron/ui/components/feedback/Spinner";
import { smallSpinnerSize } from "@dvnt/app/components/spinner-size";
import { SPINNER_AS_INDICATOR } from "@dvnt/app/features/events/ui/spinner-layout";
import { color as palette, semantic } from "@dvnt/app/lib/theme";
import { tokenAlpha } from "@dvnt/app/features/events/token-alpha";
import { EventLynkSetup } from "@dvnt/app/features/events/ui/EventLynkSetup";
import { EventFollowupSettings } from "@dvnt/app/features/events/ui/followup-settings.native";
import { isAdmissionCategory, defaultTicketTypeName } from "@dvnt/app/lib/tickets/ticket-category";
import { eventTypeOptions } from "@dvnt/app/lib/events/event-type";
import { EVENT_FLYER_ASPECT, EVENT_FLYER_GUIDANCE } from "@dvnt/app/lib/events/flyer-layout";
import { SafeAreaView } from "@dvnt/app/components/ui/html";
/**
 * Edit Event Screen
 *
 * Allows organizers to edit event details including:
 * - Title, description, date/time, location
 * - Cover image and gallery images
 *
 * Route: /(protected)/events/[id]/edit
 */

import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { DVNTAnimatedVideoView } from "@dvnt/app/components/media/DVNTAnimatedVideoView";
import {
  View,
  Text,
  ScrollView,
  Pressable,
  TextInput,
  ActivityIndicator,
  Platform,
  Switch,
} from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { Image } from "expo-image";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ErrorBoundary } from "@dvnt/app/components/error-boundary";

import {
  Check,
  Calendar,
  Clock,
  Image as ImageIcon,
  MapPin,
  X,
  Plus,
  DollarSign,
  Users,
  Tag,
  Eye,
  Video,
  Shirt,
  DoorOpen,
  Music,
  Gift,
  ChevronDown,
  UserPlus,
} from "lucide-react-native";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useColorScheme, useMediaPicker } from "@dvnt/app/lib/hooks";
import { useUIStore } from "@dvnt/app/lib/stores/ui-store";
import { useAuthStore } from "@dvnt/app/lib/stores/auth-store";
import { useEventRole } from "@dvnt/app/lib/hooks/use-event-role";
import { canEditEvent, canManageStaff } from "@dvnt/app/lib/events/event-role";
import {
  EVENT_VISIBILITY_OPTIONS,
  eventVisibilityCopy,
  showsGuestList,
} from "@dvnt/app/lib/events/event-visibility-copy";
import { useEventGuestStore } from "@dvnt/app/lib/stores/event-guest-store";
import { Avatar } from "@dvnt/app/components/ui/avatar";
import { Progress } from "@dvnt/app/components/ui/progress";
import { useMediaUpload } from "@dvnt/app/lib/hooks/use-media-upload";
import { eventsApi } from "@dvnt/app/lib/api/events";
import { addonsApi } from "@dvnt/app/lib/api/addons";
import { saveAddonCatalog } from "@dvnt/app/lib/events/save-addon-catalog";
import { catalogSaveNeedsReload } from "@dvnt/app/lib/events/catalog-save-error";
import { addonRecordToDraft, type DraftAddon } from "@dvnt/app/features/events/create/addon-form";
import { AddonsEditorNative } from "@dvnt/app/features/events/create/addons-editor.native";
import { getSessionLifecycle } from "@dvnt/app/lib/auth/session-lifecycle";
import { getAuthIdFromStore } from "@dvnt/app/lib/auth/identity";
import { resolveEventSchedule } from "@dvnt/app/features/events/create/event-form";
import { EventZonePicker } from "@dvnt/app/features/events/ui/event-zone-field";
import { EventAttendanceField } from "@dvnt/app/components/event/event-attendance-field.native";
import { useEventEditStore, eventAttendanceEditFields } from "@dvnt/app/lib/stores/event-edit-store";
import { EventPublicationField } from "@dvnt/app/features/events/ui/event-publication-field";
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
import { organizerApi } from "@dvnt/app/lib/api/organizer";
import { useQueryClient } from "@tanstack/react-query";
import { eventKeys, useUpdateEvent } from "@dvnt/app/lib/hooks/use-events";
import { DETAIL_HEADER_ROW } from "@dvnt/app/components/layout/screen-shell";
import { DetailBackButton } from "@dvnt/app/components/layout/detail-header";
import {
  LocationAutocompleteInstagram,
  type LocationData,
} from "@dvnt/app/components/ui/location-autocomplete-instagram";
import {
  isRemoteMediaUri,
  persistLocalMediaSelection,
} from "@dvnt/app/lib/media/persist-local-selection";
import {
  ticketTypesApi,
  TICKET_TYPE_CATEGORIES,
  type TicketTypeCategory,
} from "@dvnt/app/lib/api/ticket-types";

const TIER_LEVELS = ["free", "ga", "vip", "table"] as const;
type TierLevel = (typeof TIER_LEVELS)[number];

interface LocalTicketTier {
  id?: string; // undefined = new (not yet saved)
  name: string;
  category: TicketTypeCategory;
  priceDollars: string; // user types dollars, we convert to cents
  quantity: string;
  maxPerOrder: string;
  tier: TierLevel;
  description: string;
  isActive: boolean;
  // ISO string. Empty means sales open immediately on publish.
  saleStart: string;
}

function EditEventScreenContent() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { colors } = useColorScheme();
  const queryClient = useQueryClient();
  const updateEventMutation = useUpdateEvent();
  const showToast = useUIStore((s) => s.showToast);
  const currentUser = useAuthStore((state) => state.user);
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const editRole = useEventRole(id ?? "");
  const mayEdit = isAuthenticated && editRole.hasResolved && canEditEvent(editRole.role);
  const editAccess = useRef({ id, mayEdit, userId: currentUser?.id, authId: currentUser?.authId });
  editAccess.current = { id, mayEdit, userId: currentUser?.id, authId: currentUser?.authId };
  const { pickFromLibrary, requestPermissions } = useMediaPicker();
  const { uploadMultiple, isUploading, progress: uploadProgress } = useMediaUpload({ folder: "events" });

  // Form state
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [locationData, setLocationData] = useState<LocationData | null>(null);
  const [eventImages, setEventImages] = useState<string[]>([]);
  const [eventDate, setEventDate] = useState(new Date());
  const [endDate, setEndDate] = useState<Date | null>(null);
  // Zone the pickers above are read in. eventDate/endDate hold that zone's
  // wall clock as device-local Dates; save converts back to instants.
  const [eventTz, setEventTz] = useState(deviceTimeZone);
  const schedule = useMemo(
    () =>
      resolveEventSchedule({
        eventDate: eventDate.toISOString(),
        endDate: endDate ? endDate.toISOString() : null,
        eventTz,
      }),
    [eventDate, endDate, eventTz],
  );
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [showEndDatePicker, setShowEndDatePicker] = useState(false);
  const [showEndTimePicker, setShowEndTimePicker] = useState(false);
  // V2 fields
  const [price, setPrice] = useState("");
  const [maxAttendees, setMaxAttendees] = useState("");
  const category = useEventEditStore((s) => s.category);
  const setCategory = useEventEditStore((s) => s.setCategory);
  const lynkRoomId = useEventEditStore((s) => s.lynkRoomId);
  const showAttendees = useEventEditStore((s) => s.showAttendees);
  const setShowAttendees = useEventEditStore((s) => s.setShowAttendees);
  const [visibility, setVisibility] = useState("public");
  // E06: hide, or schedule going public (typed wall clock, device-local ISO).
  const [isHidden, setIsHidden] = useState(false);
  const [publishAt, setPublishAt] = useState("");
  const [dressCode, setDressCode] = useState("");
  const [doorPolicy, setDoorPolicy] = useState("");
  const [lineup, setLineup] = useState("");
  const [perks, setPerks] = useState("");
  const [youtubeVideoUrl, setYoutubeVideoUrl] = useState("");
  const [ticketingEnabled, setTicketingEnabled] = useState(false);
  const [ticketTiers, setTicketTiers] = useState<LocalTicketTier[]>([]);
  const [addons, setAddons] = useState<DraftAddon[]>([]);
  const [originalAddonIds, setOriginalAddonIds] = useState<string[]>([]);
  const [addonsDirty, setAddonsDirty] = useState(false);
  // Which tier currently has its "Sale starts" picker expanded. Indexed by
  // array position because tiers without a server id share `undefined` as
  // their identifier.
  const [openSalePickerIdx, setOpenSalePickerIdx] = useState<number | null>(
    null,
  );
  const [originalTierIds, setOriginalTierIds] = useState<Set<string>>(
    new Set(),
  );
  const [flyerImage, setFlyerImage] = useState<string | null>(null);
  const [flyerMediaType, setFlyerMediaType] = useState<"image" | "video">(
    "image",
  );
  // The still kept as the POSTER when a video owns the hero, mirroring the
  // create screen's two-slot model so an edit cannot drop one of the columns.
  const [flyerPosterImage, setFlyerPosterImage] = useState<string | null>(null);

  // Loading states
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [catalogNeedsReload, setCatalogNeedsReload] = useState(false);
  const saveLock = useRef(false);
  const screenMounted = useRef(true);
  useEffect(() => {
    screenMounted.current = true;
    return () => { screenMounted.current = false; };
  }, []);
  const [hasChanges, setHasChanges] = useState(false);
  const [originalData, setOriginalData] = useState<any>(null);

  useEffect(() => {
    if (mayEdit) requestPermissions();
  }, [mayEdit, requestPermissions]);

  const persistEventDraftAssets = useCallback(
    async (
      assets: Array<{
        uri: string;
        fileName?: string;
        mimeType?: string;
      }>,
    ) =>
      Promise.all(
        assets.map((asset) =>
          persistLocalMediaSelection(asset.uri, {
            scope: "event-drafts/images",
            fileName: asset.fileName,
            mimeType: asset.mimeType,
          }),
        ),
      ),
    [],
  );

  // Fetch event data
  useEffect(() => {
    let cancelled = false;
    async function fetchEvent() {
      if (!id || !mayEdit) return;
      setIsLoading(true);
      try {
        const event = await eventsApi.getEventById(id);
        if (cancelled) return;
        if (!event) {
          showToast("error", "Error", "Event not found");
          router.back();
          return;
        }

        // Populate form
        const ev = event as any;
        setTitle(ev.title || "");
        setDescription(ev.description || "");
        setLocation(ev.location || "");

        if (ev.locationLat && ev.locationLng) {
          setLocationData({
            name: ev.locationName || ev.location || "",
            latitude: ev.locationLat,
            longitude: ev.locationLng,
            placeId: "",
          });
        }

        // Parse images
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
        setEventImages(images);

        // Parse dates
        // Reopen the stored instants as wall-clock times in the event's
        // zone, so a 9 PM Pacific event reads 9 PM here wherever this phone
        // is. No recorded zone: this phone's zone, as the old editor did.
        const isoDate = ev.fullDate || ev.startDate || ev.date;
        const tz = normalizeTimeZone((ev as any).event_tz) ?? deviceTimeZone();
        setEventTz(tz);
        if (isoDate) {
          setEventDate(new Date(zonedIsoToLocalIso(new Date(isoDate).toISOString(), tz)));
        }
        if (ev.endDate) setEndDate(new Date(zonedIsoToLocalIso(ev.endDate, tz)));

        // V2 fields
        setPrice(ev.price != null ? String(ev.price) : "");
        setMaxAttendees(ev.maxAttendees != null ? String(ev.maxAttendees) : "");
        useEventEditStore.getState().hydrate({
          hydratedId: String(id),
          ...eventAttendanceEditFields(ev),
        });
        setVisibility(ev.visibility || "public");
        setIsHidden((ev as any).isHidden === true);
        setPublishAt(publishAtInstantToLocal((ev as any).publishAt, tz));
        setDressCode(ev.dressCode || "");
        setDoorPolicy(ev.doorPolicy || "");
        setLineup(ev.lineup || "");
        setPerks(
          Array.isArray(ev.perks) ? ev.perks.join(", ") : ev.perks || "",
        );
        setYoutubeVideoUrl(ev.youtubeVideoUrl || "");
        setTicketingEnabled(!!ev.ticketingEnabled);

        setOriginalData(ev);

        // Load existing flyer — VIDEO FIRST.
        //
        // This read `flyerImageUrl` only, so opening the editor on an event
        // with a video flyer showed the still and the editor had no idea a
        // video existed — then saving wrote whatever was in the slot back
        // into the still column, leaving the two columns describing different
        // flyers. A video flyer always takes the hero (EventFlyer resolves
        // video -> poster -> generated), so the editor has to load it that
        // way, keeping the still as its poster.
        const existingVideoUrl =
          (ev as any).flyerVideoUrl || (ev as any).videoFlyerUrl || null;
        const existingStillUrl = (ev as any).flyerImageUrl || null;
        const existingFlyerUrl = existingVideoUrl || existingStillUrl;
        if (existingFlyerUrl) {
          setFlyerImage(existingFlyerUrl);
          setFlyerMediaType(existingVideoUrl ? "video" : "image");
          setFlyerPosterImage(existingVideoUrl ? existingStillUrl : null);
        }

        // Load ticket tiers
        const dbTiers = await ticketTypesApi.getByEvent(id, false);
        if (cancelled) return;
        const activeTiers = dbTiers.filter(
          (t: any) => t.active !== false && t.is_active !== false,
        );
        setOriginalTierIds(new Set(activeTiers.map((t: any) => t.id)));
        setTicketTiers(
          activeTiers.map((t: any) => ({
            id: t.id,
            name: t.name || "",
            category: t.category || "admission",
            priceDollars:
              t.price_cents != null ? String(t.price_cents / 100) : "0",
            quantity:
              t.quantity_total != null ? String(t.quantity_total) : "100",
            maxPerOrder: t.max_per_user != null ? String(t.max_per_user) : "4",
            tier: (t.tier || "ga") as TierLevel,
            description: t.description || "",
            isActive: true,
            // Reopened as the wall clock in the event's zone, like the start.
            saleStart: saleWindowInstantToLocal(t.sale_start, tz),
          })),
        );

        const dbAddons = await addonsApi.getByEvent(id);
        if (cancelled) return;
        setAddons(dbAddons.map(addonRecordToDraft));
        setOriginalAddonIds(dbAddons.map((addon) => addon.id));
        setAddonsDirty(false);
        setIsLoading(false);
      } catch (error: any) {
        if (cancelled) return;
        console.error("[EditEvent] Fetch error:", error);
        showToast("error", "Error", error?.message || "Failed to load event");
        router.back();
      }
    }

    fetchEvent();
    return () => { cancelled = true; };
  }, [id, mayEdit, currentUser?.id, currentUser?.authId, showToast, router]);

  // Track changes
  useEffect(() => {
    if (!originalData) return;
    const od = originalData;
    const isoDate = od.fullDate || od.startDate || od.date;

    const changed =
      addonsDirty ||
      title !== (od.title || "") ||
      description !== (od.description || "") ||
      location !== (od.location || "") ||
      schedule.startIso !== new Date(isoDate || Date.now()).toISOString() ||
      (schedule.endIso ?? null) !==
        (od.endDate ? new Date(od.endDate).toISOString() : null) ||
      eventTz !== (normalizeTimeZone((od as any).event_tz) ?? deviceTimeZone()) ||
      price !== (od.price != null ? String(od.price) : "") ||
      maxAttendees !==
        (od.maxAttendees != null ? String(od.maxAttendees) : "") ||
      category !== eventAttendanceEditFields(od).category ||
      (showAttendees === true) !== eventAttendanceEditFields(od).showAttendees ||
      visibility !== (od.visibility || "public") ||
      isHidden !== ((od as any).isHidden === true) ||
      publishAtLocalToInstant(publishAt, schedule.eventTz) !== ((od as any).publishAt ?? null) ||
      dressCode !== (od.dressCode || "") ||
      doorPolicy !== (od.doorPolicy || "") ||
      lineup !== (od.lineup || "") ||
      youtubeVideoUrl !== (od.youtubeVideoUrl || "") ||
      ticketingEnabled !== !!od.ticketingEnabled ||
      flyerImage !== ((od as any).flyerVideoUrl || (od as any).videoFlyerUrl || (od as any).flyerImageUrl || null);

    setHasChanges(changed);
  }, [
    title,
    description,
    location,
    eventDate,
    endDate,
    schedule,
    eventTz,
    price,
    maxAttendees,
    category,
    showAttendees,
    visibility,
    isHidden,
    publishAt,
    dressCode,
    doorPolicy,
    lineup,
    perks,
    youtubeVideoUrl,
    ticketingEnabled,
    flyerImage,
    originalData,
    addonsDirty,
  ]);

  const handlePickImages = async () => {
    const remaining = 4 - eventImages.length;
    if (remaining <= 0) return;

    const result = await pickFromLibrary({
      maxSelection: remaining,
      allowsMultipleSelection: remaining > 1,
    });
    if (result && result.length > 0) {
      try {
        const persistedUris = await persistEventDraftAssets(result);
        setEventImages((prev) => [...prev, ...persistedUris].slice(0, 4));
        setHasChanges(true);
      } catch (error) {
        console.error("[EditEvent] Failed to persist selected images:", error);
        showToast(
          "error",
          "Media Error",
          "Failed to add the selected images. Please try again.",
        );
      }
    }
  };

  const removeImage = (index: number) => {
    setEventImages((prev) => prev.filter((_, i) => i !== index));
    setHasChanges(true);
  };

  const handleDateChange = (_event: unknown, selectedDate?: Date) => {
    setShowDatePicker(false);
    if (selectedDate) {
      const newDate = new Date(eventDate);
      newDate.setFullYear(selectedDate.getFullYear());
      newDate.setMonth(selectedDate.getMonth());
      newDate.setDate(selectedDate.getDate());
      setEventDate(newDate);
    }
  };

  const handleTimeChange = (_event: unknown, selectedTime?: Date) => {
    setShowTimePicker(false);
    if (selectedTime) {
      const newDate = new Date(eventDate);
      newDate.setHours(selectedTime.getHours());
      newDate.setMinutes(selectedTime.getMinutes());
      setEventDate(newDate);
    }
  };

  const handleEndDateChange = (_event: unknown, selectedDate?: Date) => {
    setShowEndDatePicker(false);
    if (selectedDate) {
      const base =
        endDate || new Date(eventDate.getTime() + 3 * 60 * 60 * 1000);
      base.setFullYear(selectedDate.getFullYear());
      base.setMonth(selectedDate.getMonth());
      base.setDate(selectedDate.getDate());
      setEndDate(new Date(base));
    }
  };

  const handleEndTimeChange = (_event: unknown, selectedTime?: Date) => {
    setShowEndTimePicker(false);
    if (selectedTime) {
      const base =
        endDate || new Date(eventDate.getTime() + 3 * 60 * 60 * 1000);
      base.setHours(selectedTime.getHours());
      base.setMinutes(selectedTime.getMinutes());
      setEndDate(new Date(base));
    }
  };

  const formatDate = (date: Date) => {
    return date.toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  };

  const formatTime = (date: Date) => {
    return date.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    });
  };

  const handleSave = useCallback(async () => {
    if (catalogNeedsReload) return;
    if (!mayEdit || !id || saveLock.current || isSaving) return;

    if (!title.trim()) {
      showToast("error", "Error", "Title is required");
      return;
    }
    if (schedule.error) {
      showToast("error", "Check the time", schedule.error);
      return;
    }
    const publishError = publishAtError(
      publishAtLocalToInstant(publishAt, schedule.eventTz),
      schedule.startIso,
    );
    if (publishError) {
      showToast("error", "Check the go-public time", publishError);
      return;
    }

    const startedAccess = editAccess.current;
    const expectedSessionEpoch = getSessionLifecycle().epoch;
    const expectedAuthId = getAuthIdFromStore();
    if (!expectedAuthId || !getSessionLifecycle().ready) {
      showToast("error", "Sign in required", "Wait for sign-in to finish, then try again.");
      return;
    }
    const savingCurrent = () => screenMounted.current && getSessionLifecycle().ready &&
      getSessionLifecycle().epoch === expectedSessionEpoch && getAuthIdFromStore() === expectedAuthId &&
      editAccess.current.id === startedAccess.id &&
      editAccess.current.mayEdit && editAccess.current.userId === startedAccess.userId && editAccess.current.authId === startedAccess.authId;
    const assertSavingCurrent = () => { if (!savingCurrent()) throw new Error("Your sign-in or event access changed. Reopen this event before saving."); };
    saveLock.current = true;
    setIsSaving(true);
    try {
      // MANDATORY STRIPE CONNECT CHECK — match the create flow. If the
      // organizer enabled paid ticketing here (or flipped tiers from
      // free → paid on an existing event), they must complete Stripe
      // onboarding before save, otherwise buyers hit "Organizer has
      // not completed payment setup" at checkout.
      const hasPaidTier =
        ticketingEnabled &&
        ticketTiers.some((t) => parseFloat(t.priceDollars || "0") > 0);

      // Payment setup belongs to the event owner. A co-host must never be
      // sent to connect their own bank just to change this event's prices.
      // Checkout validates the actual event owner's readiness on the server.
      if (hasPaidTier && editRole.role === "owner") {
        try {
          const status = await organizerApi.getStatus();
          const ready =
            status.connected &&
            status.charges_enabled === true &&
            status.payouts_enabled === true;
          if (!ready) {
            showToast(
              "error",
              "Connect your bank first",
              "Paid events need a Stripe payout account. Let's finish that now.",
            );
            router.push("/(protected)/events/organizer-setup" as any);
            return;
          }
        } catch (err) {
          console.error("[EditEvent] Stripe status check failed:", err);
          showToast(
            "error",
            "Couldn't verify payout setup",
            "We couldn't confirm your Stripe account status. Please try again.",
          );
          return;
        }
      }

      // Upload new images if any are local URIs
      const uploadedImages: string[] = [];
      assertSavingCurrent();
      const normalizedImages = await Promise.all(
        eventImages.map((uri) =>
          isRemoteMediaUri(uri)
            ? Promise.resolve(uri)
            : persistLocalMediaSelection(uri, { scope: "event-drafts/images" }),
        ),
      );
      assertSavingCurrent();
      setEventImages(normalizedImages);

      const localImages = normalizedImages.filter(
        (uri) => !isRemoteMediaUri(uri),
      );
      const remoteImages = normalizedImages.filter((uri) =>
        isRemoteMediaUri(uri),
      );

      if (localImages.length > 0) {
        // Convert string URIs to MediaFile format
        const mediaFiles = localImages.map((uri) => ({
          uri,
          type: "image" as const,
        }));
        const uploadResults = await uploadMultiple(mediaFiles, undefined, assertSavingCurrent);
        assertSavingCurrent();
        const successfulUploads = uploadResults
          .filter((r) => r.success && r.url)
          .map((r) => r.url!);

        if (successfulUploads.length !== localImages.length) {
          throw new Error(uploadResults.find((result) => !result.success)?.error || "An image could not be uploaded. Please try again.");
        }
        uploadedImages.push(...successfulUploads);
      }

      const allImages = [...remoteImages, ...uploadedImages];

      // Upload flyer if changed
      let flyerImageUrl: string | null | undefined = undefined; // undefined = no change
      const originalFlyerUrl = (originalData as any)?.flyerVideoUrl || (originalData as any)?.videoFlyerUrl || (originalData as any)?.flyerImageUrl || null;
      if (flyerImage !== originalFlyerUrl) {
        if (!flyerImage) {
          flyerImageUrl = null;
        } else if (isRemoteMediaUri(flyerImage)) {
          flyerImageUrl = flyerImage;
        } else {
          const normalizedFlyerUri = await persistLocalMediaSelection(
            flyerImage,
            {
              scope: "event-drafts/flyers",
            },
          );
          if (isRemoteMediaUri(normalizedFlyerUri)) {
            flyerImageUrl = normalizedFlyerUri;
          } else {
            assertSavingCurrent();
            const flyerResults = await uploadMultiple([
              {
                uri: normalizedFlyerUri,
                type: flyerMediaType as "image" | "video",
              },
            ], undefined, assertSavingCurrent);
            assertSavingCurrent();
            if (!flyerResults[0]?.success || !flyerResults[0].url) {
              throw new Error(flyerResults[0]?.error || "Flyer upload failed. Please try again.");
            }
            flyerImageUrl = flyerResults[0].url;
            setFlyerImage(flyerImageUrl);
          }
        }
      }

      // Prepare update data
      const updateData: Record<string, unknown> = {
        title: title.trim(),
        description: description.trim(),
        location: locationData?.name || location,
        startDate: schedule.startIso,
        endDate: schedule.endIso || undefined,
        eventTz: schedule.eventTz,
        price: price ? parseFloat(price) : 0,
        maxAttendees: maxAttendees ? parseInt(maxAttendees) : undefined,
        category: category || undefined,
        visibility,
        isHidden,
        showAttendees: showAttendees === true,
        publishAt: publishAtLocalToInstant(publishAt, schedule.eventTz),
        dressCode: dressCode || undefined,
        doorPolicy: doorPolicy || undefined,
        lineup: lineup || undefined,
        perks: perks || undefined,
        youtubeVideoUrl: youtubeVideoUrl.trim() || null,
        ticketingEnabled,
        // Video always takes the hero; the still is its poster and the
        // fallback for wallet passes, OG images and .ics, which cannot play
        // video. `videoFlyerUrl` was never written here at all, so an event's
        // video flyer could not be changed or removed from this screen.
        ...(flyerImageUrl !== undefined
          ? flyerMediaType === "video"
            ? { videoFlyerUrl: flyerImageUrl, flyerImageUrl: flyerPosterImage }
            : { flyerImageUrl, videoFlyerUrl: null }
          : {}),
      };

      if (locationData) {
        updateData.locationLat = locationData.latitude;
        updateData.locationLng = locationData.longitude;
        updateData.locationName = locationData.name;
      }

      if (allImages.length > 0) {
        updateData.coverImage = allImages[0];
        updateData.images = allImages.slice(1).map((url) => ({ url }));
      }

      // useUpdateEvent owns the only optimistic patch and rollback. It sanitizes
      // attendee identities and guards snapshots against newer privacy revisions.
      // A second screen-level snapshot could restore profiles after a realtime
      // opt-out, so do not patch detail/list caches or roll them back here.
      // Await the event and tier writes before navigating to the saved event.

      // 1. Event row update — must finish before navigation
      assertSavingCurrent();
      try {
        await updateEventMutation.mutateAsync({
          eventId: id,
          updates: updateData,
          expectedAuthId,
          expectedSessionEpoch,
        });
      } catch (err: any) {
        // The shared mutation handles revision-aware rollback. Only revalidate
        // here; a newer privacy choice must never be replaced with an old row.
        queryClient.invalidateQueries({ queryKey: ["events"] });
        showToast(
          "error",
          "Save Failed",
          err?.message || "Changes could not be saved. Please try again.",
        );
        setIsSaving(false);
        return;
      }

      // 2. Ticket tier creates / updates / deactivates — also awaited
      assertSavingCurrent();
      const tierPromises = ticketTiers.map(async (tier, tierIndex) => {
        assertSavingCurrent();
        const priceCents = Math.round(
          parseFloat(tier.priceDollars || "0") * 100,
        );
        const qty = parseInt(tier.quantity || "100");
        const maxPerUser = parseInt(tier.maxPerOrder || "4");

        if (!tier.id) {
          const created = await ticketTypesApi.create({
            eventId: id,
            name: tier.name || defaultTicketTypeName(tier.category),
            category: tier.category || "admission",
            description: tier.description || undefined,
            priceCents,
            quantityTotal: qty,
            maxPerUser,
            saleStart: saleWindowLocalToInstant(tier.saleStart, schedule.eventTz) ?? undefined,
          });
          if (!created?.id) throw new Error("Ticket creation was not confirmed. Reload before retrying.");
          assertSavingCurrent();
          setTicketTiers((current) => current.map((row, index) => index === tierIndex ? { ...row, id: created.id } : row));
          setOriginalTierIds((current) => new Set([...current, created.id]));
        } else {
          await ticketTypesApi.update(id, tier.id, {
            name: tier.name,
            category: tier.category || "admission",
            description: tier.description || null,
            price_cents: priceCents,
            quantity_total: qty,
            max_per_user: maxPerUser,
            sale_start: saleWindowLocalToInstant(tier.saleStart, schedule.eventTz),
          });
        }
      });

      const currentIds = new Set(
        ticketTiers.filter((t) => t.id).map((t) => t.id!),
      );
      const removedIds = [...originalTierIds].filter(
        (id) => !currentIds.has(id),
      );
      const deactivatePromises = removedIds.map(async (tid) => {
        assertSavingCurrent();
        await ticketTypesApi.deactivate(id, tid);
        if (savingCurrent()) setOriginalTierIds((current) => new Set([...current].filter((value) => value !== tid)));
      });

      const addonPromise = saveAddonCatalog({
        eventId: id, addons, originalIds: originalAddonIds,
        assertCurrent: assertSavingCurrent, current: savingCurrent,
        onCreated: (index, addonId, variants) => {
          setAddons((current) => current.map((row, i) => {
            if (i !== index) return row;
            let variantIndex = 0;
            return { ...row, dbId: addonId, variants: row.variants.map((variant) => {
              if (!variant.size.trim() && !variant.color.trim()) return variant;
              const persisted = variants?.find((item) => item.sort_order === variantIndex++);
              return persisted ? { ...variant, dbId: persisted.id } : variant;
            }) };
          }));
          setOriginalAddonIds((current) => Array.from(new Set([...current, addonId])));
        },
        onVariantPersisted: (index, variantIndex, persisted) => setAddons((current) => current.map((row, i) => i === index ? { ...row,
          variants: row.variants.map((variant, vi) => vi === variantIndex ? { ...variant, dbId: persisted.id } : variant),
        } : row)),
        onRemoved: (addonId) => setOriginalAddonIds((current) => current.filter((value) => value !== addonId)),
      });
      const outcomes = await Promise.allSettled([...tierPromises, ...deactivatePromises, addonPromise]);
      try {
        const failed = outcomes.find((outcome) => outcome.status === "rejected");
        if (failed?.status === "rejected") throw failed.reason;
      } catch (err: any) {
        // Tier sync failed but the event row already saved — surface
        // the partial failure honestly so the host can retry instead
        // of thinking the whole save went through.
        if (!savingCurrent()) return;
        console.error("[EditEvent] Tier sync error:", err);
        const uncertain = outcomes.some((outcome) => outcome.status === "rejected" && catalogSaveNeedsReload(outcome.reason));
        if (uncertain) setCatalogNeedsReload(true);
        showToast(
          "warning",
          "Partial save",
          uncertain ? "Event details saved, but we couldn't confirm all catalog changes. Reopen this editor to check the saved items before trying again." :
          "Event details saved, but some ticket or add-on changes did not apply. Your edits are still here. Check the error and try saving again.",
        );
        queryClient.invalidateQueries({ queryKey: ["tickets", "types", id] });
        queryClient.invalidateQueries({ queryKey: ["events"] });
        return;
      }
      assertSavingCurrent();

      // 3. Invalidate so the detail screen, host dashboard, ticket
      //    detail screens etc. refresh against the now-authoritative
      //    server state, including the newly persisted ticket tier changes.
      queryClient.invalidateQueries({ queryKey: ["events", "detail", id] });
      queryClient.invalidateQueries({ queryKey: ["events"] });
      queryClient.invalidateQueries({ queryKey: ["tickets", "types", id] });

      // 4. Confirmation + navigation
      showToast("success", "Saved", "Event updated successfully");
      setIsSaving(false);
      // The event, not `router.back()`. This screen is reachable from a deep
      // link and from the host menu, so "Saved" could be followed by landing
      // somewhere else entirely — or nowhere. The event you just edited is
      // the only correct destination.
      if (screenMounted.current) router.replace(`/events/${id}`);
      return;
    } catch (error: any) {
      if (!savingCurrent()) return;
      console.error("[EditEvent] Save error:", error);
      showToast("error", "Error", error?.message || "Failed to save changes");
      setIsSaving(false);
    } finally {
      saveLock.current = false;
      setIsSaving(false);
    }
  }, [
    id,
    mayEdit,
    editRole.role,
    title,
    description,
    location,
    locationData,
    eventDate,
    endDate,
    schedule,
    eventImages,
    price,
    maxAttendees,
    category,
    showAttendees,
    visibility,
    dressCode,
    doorPolicy,
    lineup,
    perks,
    youtubeVideoUrl,
    ticketingEnabled,
    ticketTiers,
    originalTierIds,
    addons,
    originalAddonIds,
    catalogNeedsReload,
    flyerImage,
    flyerMediaType,
    flyerPosterImage,
    originalData,
    isSaving,
    uploadMultiple,
    queryClient,
    showToast,
    router,
  ]);

  // Loading state
  if ((isAuthenticated && editRole.isPending && !editRole.isPaused) || (mayEdit && isLoading)) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator size="large" color={colors.primary} />
        </View>
      </SafeAreaView>
    );
  }

  if (!mayEdit) {
    return (
      <SafeAreaView edges={["top"]} className="flex-1 bg-background">
        <View className="flex-1 items-center justify-center p-6">
          <Text className="text-foreground text-center">
            {editRole.isPaused || (editRole.isError && editRole.errorStatus !== 401 && editRole.errorStatus !== 403)
              ? "We couldn't verify editing access. Check your connection and retry."
              : "Only the host and accepted co-hosts or editors can edit this event."}
          </Text>
          <Pressable onPress={() => void editRole.refetch()} className="p-4"><Text className="text-primary">Retry</Text></Pressable>
          <Pressable onPress={() => router.back()} className="p-4"><Text className="text-primary">Go back</Text></Pressable>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={["top"]} className="flex-1 bg-background">
      {/* Header */}
      <View className="w-full border-b border-border py-3">
        {/* Bar is full-bleed; only its CONTENTS cap to the content column. */}
        <View className="flex-row items-center justify-between px-4" style={DETAIL_HEADER_ROW}>
        <DetailBackButton />
        <Text className="text-lg font-semibold text-foreground">
          Edit Event
        </Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Save changes"
          onPress={handleSave}
          disabled={catalogNeedsReload || !hasChanges || isSaving || isUploading}
          hitSlop={12}
          style={{ opacity: hasChanges && !isSaving && !isUploading ? 1 : 0.5 }}
        >
          {isSaving || isUploading ? (
            <Spinner size={smallSpinnerSize(Platform.OS)} color={colors.primary} label="Saving event" style={SPINNER_AS_INDICATOR} />
          ) : (
            <Check
              size={24}
              color={hasChanges ? colors.primary : colors.mutedForeground}
            />
          )}
        </Pressable>
      </View>
      </View>

      {catalogNeedsReload && <Text accessibilityRole="alert" className="px-4 py-3 text-destructive">Reopen this editor to check saved tickets and add-ons before retrying.</Text>}
      {isUploading && (
        <View accessibilityLiveRegion="polite" className="px-4 py-3 bg-card border-b border-border">
          <Text className="text-sm text-muted-foreground mb-2">Uploading event media…</Text>
          <Progress accessibilityLabel="Event media upload progress" value={uploadProgress} />
        </View>
      )}

      <KeyboardAwareScrollView
        pointerEvents={isSaving ? "none" : "auto"}
        contentContainerStyle={{ padding: 16, paddingBottom: 100 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Images */}
        <View className="mb-6">
          <Text className="text-sm font-medium text-foreground mb-2">
            Event Images
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row gap-3">
              {eventImages.map((uri, index) => (
                <View key={`img-${index}`} className="relative">
                  <Image
                    source={{ uri }}
                    style={{ width: 100, height: 100, borderRadius: 12 }}
                    contentFit="cover"
                  />
                  <Pressable accessibilityRole="button" accessibilityLabel="Remove image"
                    onPress={() => removeImage(index)}
                    className="absolute -top-2 -right-2 bg-destructive rounded-full p-1"
                  >
                    <X size={14} color={semantic.text} />
                  </Pressable>
                  {index === 0 && (
                    <View className="absolute bottom-1 left-1 bg-black/60 px-2 py-0.5 rounded">
                      <Text className="text-white text-xs">Cover</Text>
                    </View>
                  )}
                </View>
              ))}
              {eventImages.length < 4 && (
                <Pressable
                  onPress={handlePickImages}
                  style={{
                    width: 100,
                    height: 100,
                    borderRadius: 12,
                    borderWidth: 2,
                    borderStyle: "dashed",
                    borderColor: colors.border,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Plus size={24} color={colors.mutedForeground} />
                  <Text className="text-xs text-muted-foreground mt-1">
                    Add
                  </Text>
                </Pressable>
              )}
            </View>
          </ScrollView>
        </View>

        {/* Flyer (Optional) — image or video */}
        <View className="mb-6">
          <View className="flex-row justify-between items-center mb-3">
            <View>
              <Text className="text-sm font-medium text-foreground">
                Flyer (Optional)
              </Text>
              <Text className="text-xs text-muted-foreground mt-0.5">
                {EVENT_FLYER_GUIDANCE}
              </Text>
            </View>
          </View>

          {flyerImage ? (
            <View
              className="relative rounded-2xl overflow-hidden self-start"
              style={{ width: "60%", aspectRatio: EVENT_FLYER_ASPECT }}
            >
              {flyerMediaType === "video" ? (
                <DVNTAnimatedVideoView
                  uri={flyerImage}
                  width="100%"
                  height="100%"
                  contentFit="contain"
                  isPlaying
                  muted={false}
                />
              ) : (
                <Image
                  source={{ uri: flyerImage }}
                  style={{ width: "100%", height: "100%" }}
                  contentFit="contain"
                />
              )}
              <Pressable accessibilityRole="button" accessibilityLabel="Remove flyer"
                onPress={() => {
                  setFlyerImage(null);
                  setFlyerMediaType("image");
                  setHasChanges(true);
                }}
                className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/60 items-center justify-center"
              >
                <X size={16} color={semantic.text} />
              </Pressable>
              <View className="absolute bottom-2 left-2 bg-amber-500/90 px-2 py-1 rounded-lg">
                <Text className="text-xs font-medium text-white">
                  {flyerMediaType === "video" ? "Video Flyer" : "Flyer"}
                </Text>
              </View>
            </View>
          ) : (
            <Pressable
              onPress={async () => {
                const result = await pickFromLibrary({
                  allowsMultipleSelection: false,
                  maxSelection: 1,
                  mediaTypes: ["images", "videos"],
                });
                if (result && result.length > 0) {
                  try {
                    const picked = result[0];
                    const isVideo =
                      picked.mimeType?.startsWith("video/") ||
                      picked.type === "video";
                    const [persistedUri] =
                      await persistEventDraftAssets(result);
                    setFlyerImage(persistedUri);
                    setFlyerMediaType(isVideo ? "video" : "image");
                    setHasChanges(true);
                  } catch (error) {
                    console.error(
                      "[EditEvent] Failed to persist flyer:",
                      error,
                    );
                    showToast(
                      "error",
                      "Media Error",
                      "Failed to add the flyer. Please try again.",
                    );
                  }
                }
              }}
              style={{
                width: "60%",
                aspectRatio: EVENT_FLYER_ASPECT,
                borderRadius: 16,
                borderWidth: 2,
                borderStyle: "dashed",
                borderColor: colors.border,
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
              }}
            >
              <View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 24,
                  backgroundColor: "rgba(255,255,255,0.06)",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Plus size={24} color={colors.mutedForeground} />
              </View>
              <Text className="text-xs text-muted-foreground font-medium text-center px-4">
                Add Flyer
              </Text>
              <Text className="text-[10px] text-muted-foreground/60 text-center px-4">
                Photo or video ad
              </Text>
            </Pressable>
          )}
        </View>

        {/* Title */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Title *
          </Text>
          <TextInput
            value={title}
            onChangeText={setTitle}
            placeholder="Event title"
            placeholderTextColor={colors.mutedForeground}
            maxLength={100}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
            }}
          />
        </View>

        {/* Description */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Description
          </Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Describe your event..."
            placeholderTextColor={colors.mutedForeground}
            multiline
            maxLength={2000}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
              minHeight: 120,
              textAlignVertical: "top",
            }}
          />
        </View>

        {/* Location */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Location
          </Text>
          <LocationAutocompleteInstagram
            value={location}
            placeholder="Search location..."
            onLocationSelect={(data: LocationData) => {
              setLocation(data.name);
              setLocationData(data);
            }}
            onClear={() => {
              setLocation("");
              setLocationData(null);
            }}
          />
        </View>

        {/* Date & Time */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Date & Time
          </Text>
          <View className="flex-row gap-3">
            <Pressable
              onPress={() => setShowDatePicker(true)}
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: 12,
                padding: 16,
                gap: 8,
              }}
            >
              <Calendar size={20} color={colors.mutedForeground} />
              <Text style={{ color: colors.foreground }}>
                {formatDate(eventDate)}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setShowTimePicker(true)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: 12,
                padding: 16,
                gap: 8,
              }}
            >
              <Clock size={20} color={colors.mutedForeground} />
              <Text style={{ color: colors.foreground }}>
                {formatTime(eventDate)}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Date/Time Pickers */}
        {showDatePicker && (
          <DateTimePicker
            value={eventDate}
            mode="date"
            display={Platform.OS === "ios" ? "spinner" : "default"}
            onChange={handleDateChange}
            minimumDate={new Date()}
          />
        )}
        {showTimePicker && (
          <DateTimePicker
            value={eventDate}
            mode="time"
            display={Platform.OS === "ios" ? "spinner" : "default"}
            onChange={handleTimeChange}
          />
        )}

        {/* End Date & Time */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            End Date & Time
          </Text>
          <View className="flex-row gap-3">
            <Pressable
              onPress={() => setShowEndDatePicker(true)}
              style={{
                flex: 1,
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: 12,
                padding: 16,
                gap: 8,
              }}
            >
              <Calendar size={20} color={colors.mutedForeground} />
              <Text
                style={{
                  color: endDate ? colors.foreground : colors.mutedForeground,
                }}
              >
                {endDate ? formatDate(endDate) : "Set end date"}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => setShowEndTimePicker(true)}
              style={{
                flexDirection: "row",
                alignItems: "center",
                backgroundColor: colors.card,
                borderRadius: 12,
                padding: 16,
                gap: 8,
              }}
            >
              <Clock size={20} color={colors.mutedForeground} />
              <Text
                style={{
                  color: endDate ? colors.foreground : colors.mutedForeground,
                }}
              >
                {endDate ? formatTime(endDate) : "--:--"}
              </Text>
            </Pressable>
          </View>
          {endDate && (
            <Pressable onPress={() => setEndDate(null)} className="mt-1">
              <Text className="text-xs text-destructive">Clear end date</Text>
            </Pressable>
          )}
          {schedule.error && endDate ? (
            <Text
              className="text-xs text-destructive mt-2"
              accessibilityRole="alert"
              accessibilityLiveRegion="polite"
              selectable
            >
              {schedule.error}
            </Text>
          ) : null}
          <EventZonePicker
            value={eventTz}
            onChange={setEventTz}
            at={schedule.startIso}
            accent={colors.primary}
            muted={colors.mutedForeground}
          />
        </View>

        {showEndDatePicker && (
          <DateTimePicker
            value={
              endDate || new Date(eventDate.getTime() + 3 * 60 * 60 * 1000)
            }
            mode="date"
            display={Platform.OS === "ios" ? "spinner" : "default"}
            onChange={handleEndDateChange}
            minimumDate={eventDate}
          />
        )}
        {showEndTimePicker && (
          <DateTimePicker
            value={
              endDate || new Date(eventDate.getTime() + 3 * 60 * 60 * 1000)
            }
            mode="time"
            display={Platform.OS === "ios" ? "spinner" : "default"}
            onChange={handleEndTimeChange}
          />
        )}

        {/* Price */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Price
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: colors.card,
              borderRadius: 12,
              paddingHorizontal: 16,
            }}
          >
            <DollarSign size={18} color={colors.mutedForeground} />
            <TextInput
              value={price}
              onChangeText={setPrice}
              placeholder="0 (free)"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="decimal-pad"
              style={{
                flex: 1,
                padding: 16,
                color: colors.foreground,
                fontSize: 16,
              }}
            />
          </View>
        </View>

        {/* Capacity */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Capacity
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: colors.card,
              borderRadius: 12,
              paddingHorizontal: 16,
            }}
          >
            <Users size={18} color={colors.mutedForeground} />
            <TextInput
              value={maxAttendees}
              onChangeText={setMaxAttendees}
              placeholder="Max attendees"
              placeholderTextColor={colors.mutedForeground}
              keyboardType="number-pad"
              style={{
                flex: 1,
                padding: 16,
                color: colors.foreground,
                fontSize: 16,
              }}
            />
          </View>
        </View>

        {/* Event Type: same taxonomy as create, with legacy values retained. */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">Event Type</Text>
          <View className="flex-row flex-wrap gap-2" accessibilityRole="radiogroup">
            {eventTypeOptions(category).map((option) => (
              <Pressable key={option.value} accessibilityRole="radio"
                accessibilityState={{ checked: category === option.value }}
                onPress={() => setCategory(option.value)}
                className="px-3 py-2 rounded-xl"
                style={{ backgroundColor: category === option.value ? colors.primary : colors.card }}>
                <Text style={{ color: category === option.value ? "#000" : colors.foreground }}>{option.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>

        {/* Visibility */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Visibility
          </Text>
          <View className="flex-row gap-3">
            {/* Values MUST match the DB CHECK constraint
                ('public','private','link_only'). The previous value
                "unlisted" wasn't in that list and would fail to save. */}
            {EVENT_VISIBILITY_OPTIONS.map((o) => {
              const selected = visibility === o.value;
              return (
                <Pressable
                  key={o.value}
                  onPress={() => setVisibility(o.value)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`${o.label}. ${o.summary}.`}
                  accessibilityHint={o.helper}
                  style={{
                    flex: 1,
                    paddingVertical: 12,
                    borderRadius: 12,
                    alignItems: "center",
                    backgroundColor: selected ? colors.primary : colors.card,
                  }}
                >
                  <Text
                    style={{
                      color: selected ? semantic.text : colors.foreground,
                      fontSize: 13,
                      fontWeight: selected ? "600" : "400",
                    }}
                  >
                    {o.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Explainer — mirrors the create flow so hosts see the same
              guidance whether they're making or editing an event. */}
          <View
            className="mt-3 p-3 rounded-xl"
            style={{
              backgroundColor: palette.surface,
              borderWidth: 1,
              borderColor: "rgba(255,255,255,0.06)",
            }}
          >
            <Text
              className="text-[12px] leading-[17px]"
              style={{ color: colors.mutedForeground }}
            >
              <Text className="font-bold" style={{ color: colors.foreground }}>
                {eventVisibilityCopy(visibility).label} ·{" "}
              </Text>
              {eventVisibilityCopy(visibility).helper}
            </Text>
          </View>
          {lynkRoomId ? <View className="mb-4"><EventLynkSetup enabled linked /></View> : null}
          <EventAttendanceField
            eventType={category}
            lynkRoomId={lynkRoomId}
            showAttendees={showAttendees}
            onChange={setShowAttendees}
          />
          <EventPublicationField
            isHidden={isHidden}
            onHiddenChange={setIsHidden}
            publishAt={publishAt}
            onPublishAtChange={setPublishAt}
            eventTz={schedule.eventTz}
            error={publishAtError(
              publishAtLocalToInstant(publishAt, schedule.eventTz),
              schedule.startIso,
            )}
            accent={colors.primary}
            muted={colors.mutedForeground}
          />
        </View>

        {/* Guest list — private only. A link-only event lets anyone holding
            the URL in, so a list there would grant a permission everyone
            already has while implying a restriction. */}
        {showsGuestList(visibility) ? (
          <View className="mb-4">
            <GuestListSection eventId={Number(id)} />
          </View>
        ) : null}

        {/* Ticketing Toggle — visible on EVERY event so a free event can
            be flipped paid (and vice versa) without leaving the screen. */}
        <View
          className="mb-4"
          style={{
            backgroundColor: colors.card,
            borderRadius: 12,
            padding: 16,
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
            }}
          >
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text
                style={{
                  color: colors.foreground,
                  fontSize: 16,
                  fontWeight: "600",
                }}
              >
                Sell tickets for this event
              </Text>
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontSize: 12,
                  marginTop: 2,
                  lineHeight: 16,
                }}
              >
                Turn this on to charge for entry, add VIP, or sell paid
                add-ons like coat check, drink tokens, or bottle service.
                You can keep general admission free and still sell extras.
              </Text>
            </View>
            <Switch
              value={ticketingEnabled}
              onValueChange={setTicketingEnabled}
              trackColor={{ false: colors.border, true: colors.primary }}
            />
          </View>
        </View>

        {/* Ticket Tiers */}
        {ticketingEnabled && (
          <View className="mb-4">
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                marginBottom: 12,
              }}
            >
              <Text className="text-sm font-medium text-foreground">
                Ticket Tiers
              </Text>
              <Pressable
                onPress={() => {
                  setTicketTiers((prev) => [
                    ...prev,
                    {
                      name: "General Admission",
                      category: "admission",
                      priceDollars: "0",
                      quantity: "100",
                      maxPerOrder: "4",
                      tier: "ga",
                      description: "",
                      isActive: true,
                      saleStart: "",
                    },
                  ]);
                  setHasChanges(true);
                }}
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                  backgroundColor: tokenAlpha(palette.violet, 0.15),
                  paddingHorizontal: 12,
                  paddingVertical: 6,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: tokenAlpha(palette.violet, 0.3),
                }}
              >
                <Plus size={14} color={palette.violet} />
                <Text
                  style={{ color: palette.violet, fontSize: 13, fontWeight: "600" }}
                >
                  Add Tier
                </Text>
              </Pressable>
            </View>

            {ticketTiers.length === 0 && (
              <Text
                style={{
                  color: colors.mutedForeground,
                  fontSize: 13,
                  textAlign: "center",
                  paddingVertical: 16,
                }}
              >
                No ticket tiers yet. Tap "Add Tier" to create one.
              </Text>
            )}

            {ticketTiers.map((tier, idx) => (
              <View
                key={idx}
                style={{
                  backgroundColor: colors.card,
                  borderRadius: 14,
                  padding: 16,
                  marginBottom: 10,
                  borderWidth: 1,
                  borderColor:
                    tier.tier === "vip"
                      ? tokenAlpha(palette.violet, 0.3)
                      : tier.tier === "table"
                        ? "rgba(255,91,252,0.3)"
                        : tier.tier === "free"
                          ? tokenAlpha(semantic.info, 0.3)
                          : "rgba(52,162,223,0.3)",
                }}
              >
                {/* Admission styles do not classify services/products. */}
                {isAdmissionCategory(tier.category) ? <View
                  style={{ flexDirection: "row", gap: 6, marginBottom: 12 }}
                >
                  {TIER_LEVELS.map((lvl) => (
                    <Pressable
                      key={lvl}
                      onPress={() => {
                        const updated = [...ticketTiers];
                        updated[idx] = { ...updated[idx], tier: lvl };
                        if (lvl === "free") updated[idx].priceDollars = "0";
                        setTicketTiers(updated);
                        setHasChanges(true);
                      }}
                      style={{
                        flex: 1,
                        paddingVertical: 6,
                        borderRadius: 8,
                        alignItems: "center",
                        backgroundColor:
                          tier.tier === lvl
                            ? lvl === "vip"
                              ? palette.violet
                              : lvl === "table"
                                ? palette.magenta
                                : lvl === "free"
                                  ? semantic.info
                                  : "#34A2DF"
                            : "transparent",
                        borderWidth: 1,
                        borderColor:
                          tier.tier === lvl ? "transparent" : colors.border,
                      }}
                    >
                      <Text
                        style={{
                          color:
                            tier.tier === lvl ? semantic.text : colors.mutedForeground,
                          fontSize: 11,
                          fontWeight: "600",
                          textTransform: "uppercase",
                        }}
                      >
                        {lvl}
                      </Text>
                    </Pressable>
                  ))}
                </View> : null}

                <View
                  style={{ flexDirection: "row", gap: 6, marginBottom: 12 }}
                >
                  {TICKET_TYPE_CATEGORIES.map((option) => {
                    const selected =
                      (tier.category || "admission") === option.value;
                    return (
                      <Pressable
                        key={option.value}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          const updated = [...ticketTiers];
                          updated[idx] = {
                            ...updated[idx],
                            category: option.value,
                          };
                          setTicketTiers(updated);
                          setHasChanges(true);
                        }}
                        style={{
                          flex: 1,
                          paddingVertical: 7,
                          borderRadius: 8,
                          alignItems: "center",
                          backgroundColor: selected
                            ? colors.primary
                            : "transparent",
                          borderWidth: 1,
                          borderColor: selected ? "transparent" : colors.border,
                        }}
                      >
                        <Text
                          numberOfLines={1}
                          style={{
                            color: selected
                              ? colors.primaryForeground
                              : colors.mutedForeground,
                            fontSize: 11,
                            fontWeight: "700",
                          }}
                        >
                          {option.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>

                {/* Active category hint — tells the organizer what this
                    tier actually represents so they don't conflate
                    "GA admission" with "drink token" at $5 each. */}
                {(() => {
                  const active = TICKET_TYPE_CATEGORIES.find(
                    (c) => c.value === (tier.category || "admission"),
                  );
                  if (!active) return null;
                  return (
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontSize: 11,
                        marginBottom: 10,
                        lineHeight: 15,
                      }}
                    >
                      {active.hint}
                    </Text>
                  );
                })()}

                {/* Name */}
                <TextInput
                  value={tier.name}
                  onChangeText={(v) => {
                    const updated = [...ticketTiers];
                    updated[idx] = { ...updated[idx], name: v };
                    setTicketTiers(updated);
                    setHasChanges(true);
                  }}
                  placeholder="Tier name"
                  placeholderTextColor={colors.mutedForeground}
                  style={{
                    color: colors.foreground,
                    fontSize: 15,
                    fontWeight: "600",
                    marginBottom: 10,
                    paddingVertical: 4,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                  }}
                />

                {/* Price + Quantity row */}
                <View
                  style={{ flexDirection: "row", gap: 10, marginBottom: 10 }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontSize: 11,
                        marginBottom: 4,
                      }}
                    >
                      Price ($)
                    </Text>
                    <TextInput
                      value={tier.priceDollars}
                      onChangeText={(v) => {
                        const updated = [...ticketTiers];
                        updated[idx] = { ...updated[idx], priceDollars: v };
                        setTicketTiers(updated);
                        setHasChanges(true);
                      }}
                      placeholder="0"
                      placeholderTextColor={colors.mutedForeground}
                      keyboardType="decimal-pad"
                      editable={!isAdmissionCategory(tier.category) || tier.tier !== "free"}
                      style={{
                        color:
                          isAdmissionCategory(tier.category) && tier.tier === "free"
                            ? colors.mutedForeground
                            : colors.foreground,
                        fontSize: 15,
                        fontWeight: "600",
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        backgroundColor: "rgba(255,255,255,0.05)",
                        borderRadius: 8,
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontSize: 11,
                        marginBottom: 4,
                      }}
                    >
                      Quantity
                    </Text>
                    <TextInput
                      value={tier.quantity}
                      onChangeText={(v) => {
                        const updated = [...ticketTiers];
                        updated[idx] = { ...updated[idx], quantity: v };
                        setTicketTiers(updated);
                        setHasChanges(true);
                      }}
                      placeholder="100"
                      placeholderTextColor={colors.mutedForeground}
                      keyboardType="number-pad"
                      style={{
                        color: colors.foreground,
                        fontSize: 15,
                        fontWeight: "600",
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        backgroundColor: "rgba(255,255,255,0.05)",
                        borderRadius: 8,
                      }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontSize: 11,
                        marginBottom: 4,
                      }}
                    >
                      Max/Order
                    </Text>
                    <TextInput
                      value={tier.maxPerOrder}
                      onChangeText={(v) => {
                        const updated = [...ticketTiers];
                        updated[idx] = { ...updated[idx], maxPerOrder: v };
                        setTicketTiers(updated);
                        setHasChanges(true);
                      }}
                      placeholder="4"
                      placeholderTextColor={colors.mutedForeground}
                      keyboardType="number-pad"
                      style={{
                        color: colors.foreground,
                        fontSize: 15,
                        fontWeight: "600",
                        paddingVertical: 6,
                        paddingHorizontal: 10,
                        backgroundColor: "rgba(255,255,255,0.05)",
                        borderRadius: 8,
                      }}
                    />
                  </View>
                </View>

                {/* Description */}
                <TextInput
                  value={tier.description}
                  onChangeText={(v) => {
                    const updated = [...ticketTiers];
                    updated[idx] = { ...updated[idx], description: v };
                    setTicketTiers(updated);
                    setHasChanges(true);
                  }}
                  placeholder="Perks description (optional)"
                  placeholderTextColor={colors.mutedForeground}
                  multiline
                  style={{
                    color: colors.foreground,
                    fontSize: 13,
                    paddingVertical: 6,
                    marginBottom: 10,
                    borderBottomWidth: 1,
                    borderBottomColor: colors.border,
                    minHeight: 36,
                  }}
                />

                {/* Sale start — when this tier becomes purchasable.
                    Empty = opens immediately on publish. */}
                <Pressable
                  onPress={() =>
                    setOpenSalePickerIdx(
                      openSalePickerIdx === idx ? null : idx,
                    )
                  }
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 10,
                    backgroundColor: "rgba(255,255,255,0.05)",
                    borderRadius: 8,
                    paddingVertical: 8,
                    paddingHorizontal: 10,
                    marginBottom: 10,
                  }}
                >
                  <Calendar size={14} color={colors.mutedForeground} />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        color: colors.mutedForeground,
                        fontSize: 10,
                        letterSpacing: 1.2,
                        fontWeight: "700",
                      }}
                    >
                      SALE STARTS
                    </Text>
                    <Text
                      style={{
                        color: colors.foreground,
                        fontSize: 14,
                        fontWeight: "600",
                        marginTop: 2,
                      }}
                    >
                      {tier.saleStart
                        ? saleWindowLabel(tier.saleStart, eventTz)
                        : "Immediately on publish"}
                    </Text>
                  </View>
                  {tier.saleStart ? (
                    <Pressable
                      onPress={(e) => {
                        e.stopPropagation();
                        const updated = [...ticketTiers];
                        updated[idx] = { ...updated[idx], saleStart: "" };
                        setTicketTiers(updated);
                        setHasChanges(true);
                        setOpenSalePickerIdx(null);
                      }}
                      hitSlop={10}
                    >
                      <Text
                        style={{
                          color: palette.violet,
                          fontSize: 12,
                          fontWeight: "700",
                        }}
                      >
                        Clear
                      </Text>
                    </Pressable>
                  ) : null}
                </Pressable>
                {openSalePickerIdx === idx && (
                  <View
                    style={{
                      backgroundColor: palette.surface,
                      borderRadius: 8,
                      overflow: "hidden",
                      marginBottom: 10,
                    }}
                  >
                    <DateTimePicker
                      value={
                        tier.saleStart ? new Date(tier.saleStart) : new Date()
                      }
                      mode="datetime"
                      display={Platform.OS === "ios" ? "spinner" : "default"}
                      minimumDate={new Date()}
                      themeVariant="dark"
                      style={{ width: "100%" }}
                      onChange={(_, picked) => {
                        if (Platform.OS === "android") {
                          setOpenSalePickerIdx(null);
                        }
                        if (picked) {
                          const updated = [...ticketTiers];
                          updated[idx] = {
                            ...updated[idx],
                            saleStart: picked.toISOString(),
                          };
                          setTicketTiers(updated);
                          setHasChanges(true);
                        }
                      }}
                    />
                  </View>
                )}

                {/* Remove */}
                <Pressable
                  onPress={() => {
                    setTicketTiers((prev) => prev.filter((_, i) => i !== idx));
                    setHasChanges(true);
                  }}
                  style={{
                    alignSelf: "flex-start",
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                  }}
                >
                  <X size={14} color={semantic.danger} />
                  <Text style={{ color: semantic.danger, fontSize: 12 }}>
                    Remove tier
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}

        {/* YouTube Video URL */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            YouTube Video URL
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              backgroundColor: colors.card,
              borderRadius: 12,
              paddingHorizontal: 16,
            }}
          >
            <Video size={18} color={colors.mutedForeground} />
            <TextInput
              value={youtubeVideoUrl}
              onChangeText={setYoutubeVideoUrl}
              placeholder="https://youtube.com/watch?v=..."
              placeholderTextColor={colors.mutedForeground}
              autoCapitalize="none"
              autoCorrect={false}
              style={{
                flex: 1,
                padding: 16,
                color: colors.foreground,
                fontSize: 16,
              }}
            />
          </View>
        </View>

        {/* Dress Code */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Dress Code
          </Text>
          <TextInput
            value={dressCode}
            onChangeText={setDressCode}
            placeholder="e.g. Smart casual — No sneakers"
            placeholderTextColor={colors.mutedForeground}
            maxLength={200}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
            }}
          />
        </View>

        {/* Door Policy */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Door Policy
          </Text>
          <TextInput
            value={doorPolicy}
            onChangeText={setDoorPolicy}
            placeholder="e.g. 21+ with valid ID"
            placeholderTextColor={colors.mutedForeground}
            maxLength={200}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
            }}
          />
        </View>

        {/* Lineup */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            Lineup / Performers
          </Text>
          <TextInput
            value={lineup}
            onChangeText={setLineup}
            placeholder="DJ sets, performers, speakers..."
            placeholderTextColor={colors.mutedForeground}
            multiline
            maxLength={1000}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
              minHeight: 80,
              textAlignVertical: "top",
            }}
          />
        </View>

        {/* Perks */}
        <View className="mb-4">
          <Text className="text-sm font-medium text-foreground mb-2">
            What's Included
          </Text>
          <TextInput
            value={perks}
            onChangeText={setPerks}
            placeholder="Complimentary drinks, VIP access..."
            placeholderTextColor={colors.mutedForeground}
            multiline
            maxLength={1000}
            style={{
              backgroundColor: colors.card,
              borderRadius: 12,
              padding: 16,
              color: colors.foreground,
              fontSize: 16,
              minHeight: 80,
              textAlignVertical: "top",
            }}
          />
        </View>
        <View className="mb-6">
          <Text className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-2">Ticket add-ons</Text>
          <AddonsEditorNative
            addons={addons}
            onChange={(next) => { setAddons(next); setAddonsDirty(true); }}
            tierOptions={ticketTiers.filter((tier) => tier.id).map((tier) => ({ id: tier.id!, name: tier.name }))}
          />
        </View>
        {canManageStaff(editRole.role) && <EventFollowupSettings eventId={Number(id)} />}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

export default function EditEventScreen() {
  const router = useRouter();
  return (
    <ErrorBoundary screenName="EditEventDetail" onGoBack={() => router.back()}>
      <EditEventScreenContent />
    </ErrorBoundary>
  );
}

// ── GuestListSection ────────────────────────────────────────────────────────
// The guest list of an event that already exists, so every change writes
// straight through — no Save needed, and Save stays about the event's own
// fields. Create stages guests instead and writes them after publish.
//
// A guest is not a co-organizer: a co-organizer manages the event, a guest can
// see it and attend it. Both are host-authorized server-side.
//
// ponytail: usernames only. `event-invite-guests` accepts an email and
// `can_view_event` honours it once an account verifies that address, but the
// invitee needs a claim screen to land on after signup and that does not exist
// yet. Shipping the field without it would send mail nobody could act on.
function GuestListSection({ eventId }: { eventId: number }) {
  const { colors } = useColorScheme();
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

  useEffect(() => {
    if (!Number.isFinite(eventId) || eventId <= 0) return;
    load(eventId);
    return () => reset();
  }, [eventId, load, reset]);

  // ponytail: a setTimeout ref, same as the web field. A pacer Debouncer
  // here would be a second mechanism for one 300ms input.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    <View className="bg-card rounded-2xl p-4">
      <View className="flex-row items-center gap-2 mb-1">
        <UserPlus size={18} color={colors.mutedForeground} />
        <Text className="text-sm font-semibold text-foreground">Guest list</Text>
      </View>
      <Text className="text-xs text-muted-foreground mb-3">
        Nobody can find a private event, so add the people you want there.
        Guests can see and attend it; they can&apos;t edit it or see the
        dashboard.
      </Text>

      {error ? (
        <Text
          accessibilityRole="alert"
          className="text-xs mb-3"
          style={{ color: colors.destructive ?? "#FF8A8A" }}
        >
          {error}
        </Text>
      ) : null}

      {loading ? (
        <Text className="text-xs text-muted-foreground mb-3">
          Loading the guest list…
        </Text>
      ) : guests.length > 0 ? (
        <View className="flex-row flex-wrap gap-2 mb-3">
          {guests.map((g) => {
            // ponytail: handle, not name. An already-invited guest comes back
            // from `event-invite-guests` list, which resolves only username
            // and avatar — a name here needs that edge function to select it
            // too, and a deploy. The search rows below do show names, which
            // is where someone is choosing between people.
            const label = g.username ? `@${g.username}` : (g.email ?? "Guest");
            return (
              <View
                key={g.id}
                className="flex-row items-center gap-2 bg-muted px-3 py-1.5 rounded-full"
              >
                <Avatar uri={g.avatar} username={g.username ?? ""} size={20} />
                <Text className="text-sm text-foreground">{label}</Text>
                <Pressable
                  onPress={() => revoke(g)}
                  disabled={pending === (g.username ?? g.email)}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${label} from the guest list`}
                >
                  <X size={12} color={colors.mutedForeground} />
                </Pressable>
              </View>
            );
          })}
        </View>
      ) : null}

      <TextInput
        className="py-2.5 text-base text-foreground"
        placeholder="Search by name or username..."
        placeholderTextColor={colors.mutedForeground}
        value={search}
        onChangeText={setSearch}
        autoCapitalize="none"
        autoCorrect={false}
      />

      {results.length > 0 && (
        <View className="mt-2 border-t border-border pt-2">
          {results
            .filter((u) => !guests.some((g) => g.username === u.username))
            .map((user) => (
              <Pressable
                key={user.id}
                disabled={pending === user.username}
                onPress={() => invite(user.username)}
                className="flex-row items-center gap-3 py-2.5"
              >
                <Avatar uri={user.avatar} username={user.username} size={32} />
                <View className="flex-1">
                  <Text className="text-sm font-semibold text-foreground">
                    {user.name}
                  </Text>
                  <Text className="text-xs text-muted-foreground">
                    @{user.username}
                  </Text>
                </View>
                {pending === user.username ? (
                  <Text className="text-xs text-muted-foreground">Adding…</Text>
                ) : (
                  <Plus size={16} color={colors.primary} />
                )}
              </Pressable>
            ))}
        </View>
      )}

      {guests.length > 0 ? (
        <Text className="text-xs text-muted-foreground mt-3">
          {guests.length} {guests.length === 1 ? "guest" : "guests"} · added and
          removed right away. Guests can see and attend this event; they
          can&apos;t edit it — that&apos;s a co-organizer.
        </Text>
      ) : null}
    </View>
  );
}
