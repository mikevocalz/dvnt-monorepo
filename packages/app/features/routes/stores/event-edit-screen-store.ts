import type { DraftAddon } from "@dvnt/app/features/events/create/addon-form";
import type { TicketTypeCategory } from "@dvnt/app/lib/api/ticket-types";
import type { LocationData } from "@dvnt/app/components/ui/location-autocomplete-instagram";
import { deviceTimeZone } from "@dvnt/app/lib/events/event-zone";
import { createScopedStore, fieldSetter, type Setter } from "./scoped-store";

export const TIER_LEVELS = ["free", "ga", "vip", "table"] as const;
export type TierLevel = (typeof TIER_LEVELS)[number];

export interface LocalTicketTier {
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

/** Form, picker and load/save state of the event editor (`events/[id]/edit`). */
export interface EventEditScreenState {
  title: string;
  description: string;
  location: string;
  locationData: LocationData | null;
  eventImages: string[];
  eventDate: Date;
  endDate: Date | null;
  /**
   * Zone the pickers are read in. eventDate/endDate hold that zone's wall
   * clock as device-local Dates; save converts back to instants.
   */
  eventTz: string;
  showDatePicker: boolean;
  showTimePicker: boolean;
  showEndDatePicker: boolean;
  showEndTimePicker: boolean;
  price: string;
  maxAttendees: string;
  visibility: string;
  /** E06: hide, or schedule going public (typed wall clock, device-local ISO). */
  isHidden: boolean;
  publishAt: string;
  dressCode: string;
  doorPolicy: string;
  lineup: string;
  perks: string;
  youtubeVideoUrl: string;
  ticketingEnabled: boolean;
  ticketTiers: LocalTicketTier[];
  addons: DraftAddon[];
  originalAddonIds: string[];
  addonsDirty: boolean;
  /**
   * Which tier has its "Sale starts" picker expanded. Indexed by array
   * position because tiers without a server id share `undefined` as their
   * identifier.
   */
  openSalePickerIdx: number | null;
  originalTierIds: Set<string>;
  flyerImage: string | null;
  flyerMediaType: "image" | "video";
  /**
   * The still kept as the POSTER when a video owns the hero, mirroring the
   * create screen's two-slot model so an edit cannot drop one of the columns.
   */
  flyerPosterImage: string | null;
  isLoading: boolean;
  isSaving: boolean;
  catalogNeedsReload: boolean;
  hasChanges: boolean;
  originalData: any;
  setTitle: Setter<string>;
  setDescription: Setter<string>;
  setLocation: Setter<string>;
  setLocationData: Setter<LocationData | null>;
  setEventImages: Setter<string[]>;
  setEventDate: Setter<Date>;
  setEndDate: Setter<Date | null>;
  setEventTz: Setter<string>;
  setShowDatePicker: Setter<boolean>;
  setShowTimePicker: Setter<boolean>;
  setShowEndDatePicker: Setter<boolean>;
  setShowEndTimePicker: Setter<boolean>;
  setPrice: Setter<string>;
  setMaxAttendees: Setter<string>;
  setVisibility: Setter<string>;
  setIsHidden: Setter<boolean>;
  setPublishAt: Setter<string>;
  setDressCode: Setter<string>;
  setDoorPolicy: Setter<string>;
  setLineup: Setter<string>;
  setPerks: Setter<string>;
  setYoutubeVideoUrl: Setter<string>;
  setTicketingEnabled: Setter<boolean>;
  setTicketTiers: Setter<LocalTicketTier[]>;
  setAddons: Setter<DraftAddon[]>;
  setOriginalAddonIds: Setter<string[]>;
  setAddonsDirty: Setter<boolean>;
  setOpenSalePickerIdx: Setter<number | null>;
  setOriginalTierIds: Setter<Set<string>>;
  setFlyerImage: Setter<string | null>;
  setFlyerMediaType: Setter<"image" | "video">;
  setFlyerPosterImage: Setter<string | null>;
  setIsLoading: Setter<boolean>;
  setIsSaving: Setter<boolean>;
  setCatalogNeedsReload: Setter<boolean>;
  setHasChanges: Setter<boolean>;
  setOriginalData: Setter<any>;
}

export const eventEditScreenStore = createScopedStore<EventEditScreenState>(
  (set) => ({
    title: "",
    description: "",
    location: "",
    locationData: null,
    eventImages: [],
    eventDate: new Date(),
    endDate: null,
    eventTz: deviceTimeZone(),
    showDatePicker: false,
    showTimePicker: false,
    showEndDatePicker: false,
    showEndTimePicker: false,
    price: "",
    maxAttendees: "",
    visibility: "public",
    isHidden: false,
    publishAt: "",
    dressCode: "",
    doorPolicy: "",
    lineup: "",
    perks: "",
    youtubeVideoUrl: "",
    ticketingEnabled: false,
    ticketTiers: [],
    addons: [],
    originalAddonIds: [],
    addonsDirty: false,
    openSalePickerIdx: null,
    originalTierIds: new Set(),
    flyerImage: null,
    flyerMediaType: "image",
    flyerPosterImage: null,
    isLoading: true,
    isSaving: false,
    catalogNeedsReload: false,
    hasChanges: false,
    originalData: null,
    setTitle: fieldSetter(set, "title"),
    setDescription: fieldSetter(set, "description"),
    setLocation: fieldSetter(set, "location"),
    setLocationData: fieldSetter(set, "locationData"),
    setEventImages: fieldSetter(set, "eventImages"),
    setEventDate: fieldSetter(set, "eventDate"),
    setEndDate: fieldSetter(set, "endDate"),
    setEventTz: fieldSetter(set, "eventTz"),
    setShowDatePicker: fieldSetter(set, "showDatePicker"),
    setShowTimePicker: fieldSetter(set, "showTimePicker"),
    setShowEndDatePicker: fieldSetter(set, "showEndDatePicker"),
    setShowEndTimePicker: fieldSetter(set, "showEndTimePicker"),
    setPrice: fieldSetter(set, "price"),
    setMaxAttendees: fieldSetter(set, "maxAttendees"),
    setVisibility: fieldSetter(set, "visibility"),
    setIsHidden: fieldSetter(set, "isHidden"),
    setPublishAt: fieldSetter(set, "publishAt"),
    setDressCode: fieldSetter(set, "dressCode"),
    setDoorPolicy: fieldSetter(set, "doorPolicy"),
    setLineup: fieldSetter(set, "lineup"),
    setPerks: fieldSetter(set, "perks"),
    setYoutubeVideoUrl: fieldSetter(set, "youtubeVideoUrl"),
    setTicketingEnabled: fieldSetter(set, "ticketingEnabled"),
    setTicketTiers: fieldSetter(set, "ticketTiers"),
    setAddons: fieldSetter(set, "addons"),
    setOriginalAddonIds: fieldSetter(set, "originalAddonIds"),
    setAddonsDirty: fieldSetter(set, "addonsDirty"),
    setOpenSalePickerIdx: fieldSetter(set, "openSalePickerIdx"),
    setOriginalTierIds: fieldSetter(set, "originalTierIds"),
    setFlyerImage: fieldSetter(set, "flyerImage"),
    setFlyerMediaType: fieldSetter(set, "flyerMediaType"),
    setFlyerPosterImage: fieldSetter(set, "flyerPosterImage"),
    setIsLoading: fieldSetter(set, "isLoading"),
    setIsSaving: fieldSetter(set, "isSaving"),
    setCatalogNeedsReload: fieldSetter(set, "catalogNeedsReload"),
    setHasChanges: fieldSetter(set, "hasChanges"),
    setOriginalData: fieldSetter(set, "originalData"),
  }),
  "eventEditScreenStore",
);
