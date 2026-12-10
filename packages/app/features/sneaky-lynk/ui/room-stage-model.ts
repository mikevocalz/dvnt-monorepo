/**
 * The glue between a room screen and the layout module (room-layout.ts,
 * room-order.ts). Pure, no React, so the app and web stages share one
 * reading of the rules and the tests run under `node --test`.
 *
 * A screen hands in its participants as `StagePerson`s plus the measured
 * stage box and the viewer's choices; it gets back the display order (kept
 * stable while only speech changes), the resolved view and the layout.
 */
import {
  layoutRoom,
  resolveView,
  tierFor,
  type LayoutOutput,
  type LayoutPlatform,
  type PageInfo,
  type PersonRole,
  type SimulcastLayer,
  type Size,
  type ViewName,
  type Density,
} from "./room-layout.ts";
import { stableOrder, type StableOrder } from "./room-order.ts";

export interface StagePerson {
  readonly id: string;
  readonly role: PersonRole;
  readonly hasVideo: boolean;
  /** Any monotonic join time; the screen's roster index works. */
  readonly joinedAt: number;
  readonly handRaisedAt: number | null;
}

/** Map a roster role string onto the layout's three roles. */
export function toPersonRole(role: string | null | undefined): PersonRole {
  if (role === "host") return "host";
  if (role === "co-host" || role === "cohost" || role === "co_host") return "co-host";
  return "guest";
}

/** The viewer's remembered choices (room-view-store.ts). */
export interface ViewPrefs {
  readonly view: ViewName | null;
  readonly density: Density;
  readonly hideNoVideo: boolean;
  readonly hideSelf: boolean;
}

export const DEFAULT_VIEW_PREFS: ViewPrefs = {
  view: null,
  density: "default",
  hideNoVideo: false,
  hideSelf: false,
};

export interface StageModelInput {
  readonly stage: Size;
  readonly people: readonly StagePerson[];
  readonly selfId: string;
  readonly prefs: ViewPrefs;
  /** "Use this view for everyone", when the room has one. */
  readonly hostDefault: ViewName | null;
  readonly isEvent: boolean;
  /** Zero-based page the viewer is on. */
  readonly page: number;
  readonly pins: readonly string[];
  readonly spotlight: readonly string[];
  readonly platform: LayoutPlatform;
  readonly mainSpeakerId: string | null;
  readonly chipSpeakerId: string | null;
  /** Most recent first (speech-hold.ts `recentSpeakerIds`). */
  readonly recentSpeakers: readonly string[];
  /** Last result's order, so speech alone never moves a tile. */
  readonly previousOrder: StableOrder | null;
  /** Last result's view, for the 6-person dead band in resolveView. */
  readonly previousView: ViewName | null;
}

export interface StageModel {
  readonly order: StableOrder;
  readonly view: ViewName;
  readonly viewSource: "saved" | "host" | "auto";
  readonly layout: LayoutOutput;
}

export function buildStageModel(input: StageModelInput): StageModel {
  const order = stableOrder(input.previousOrder, input.people, {
    pins: input.pins,
    spotlight: input.spotlight,
    recentSpeakers: input.recentSpeakers,
  });
  const byId = new Map(input.people.map((p) => [p.id, p]));
  const { view, source } = resolveView({
    saved: input.prefs.view,
    hostDefault: input.hostDefault,
    isEvent: input.isEvent,
    hasCohost: input.people.some((p) => p.role === "co-host"),
    tier: tierFor(input.stage),
    count: input.people.length,
    previous: input.previousView,
  });
  const layout = layoutRoom({
    stage: input.stage,
    people: order.ids
      .map((id) => byId.get(id))
      .filter((p): p is StagePerson => p !== undefined)
      .map((p) => ({ id: p.id, role: p.role, hasVideo: p.hasVideo })),
    view,
    viewer: {
      selfId: input.selfId,
      pins: input.pins,
      hideSelf: input.prefs.hideSelf,
      hideNoVideo: input.prefs.hideNoVideo,
      density: input.prefs.density,
      page: input.page,
    },
    spotlight: input.spotlight,
    platform: input.platform,
    mainSpeakerId: input.mainSpeakerId,
    chipSpeakerId: input.chipSpeakerId,
  });
  return { order, view, viewSource: source, layout };
}

/**
 * Page band text: Grid "People 1 to 8 of 50", Hosts view "Guests 1 to 6 of 48"
 * (07-handoff section 6).
 */
export function pageText(pages: PageInfo, mode: ViewName | LayoutOutput["mode"]): string {
  // By the mode laid out, not the view chosen: a Hosts view too short for its
  // host row falls back to Grid, which pages everyone.
  const noun = mode === "stage" ? "Guests" : "People";
  return `${noun} ${pages.first} to ${pages.last} of ${pages.total}`;
}

/**
 * Who gets video. Everyone else on the stage is audio only. Your own tile is
 * local preview and never needs a remote decode, so it is always included.
 */
export function videoIds(layout: LayoutOutput, selfId: string): ReadonlySet<string> {
  const ids = new Set(layout.decode.map((claim) => claim.id));
  ids.add(selfId);
  return ids;
}

/** The simulcast layer to ask for per remote peer; null means no video wanted. */
export function receiveLayers(layout: LayoutOutput): ReadonlyMap<string, SimulcastLayer> {
  return new Map(layout.decode.map((claim) => [claim.id, claim.layer]));
}

/**
 * Layer requests for remote camera tracks. Tracks with no decode claim get
 * "low": the client SDKs have no per-track unsubscribe (only
 * `RemoteTrack.setReceivedQuality`), so the cheapest layer is the closest the
 * client can get to "audio only" for the video it does not draw.
 */
export function layerRequests(
  layout: LayoutOutput,
  remoteIds: readonly string[],
): Array<{ id: string; layer: SimulcastLayer }> {
  const layers = receiveLayers(layout);
  return remoteIds.map((id) => ({ id, layer: layers.get(id) ?? "low" }));
}

/** The parts of a room that say it belongs to an event (DiscoveryEventFields). */
export interface EventRoomFields {
  readonly eventId?: number | null;
  readonly sneakyLynkEvent?: boolean | null;
}

/**
 * A Lynk event room opens in the Hosts view unless the person chose another
 * (resolveView rule 3). A room bound to an event carries its event id.
 */
export function isEventRoom(room: EventRoomFields | null | undefined): boolean {
  if (!room) return false;
  if (room.sneakyLynkEvent === true) return true;
  return typeof room.eventId === "number" && Number.isSafeInteger(room.eventId) && room.eventId > 0;
}

/** A host's "Use this view for everyone" value, or null when it is not a view. */
export function parseHostDefault(value: unknown): ViewName | null {
  return value === "stage" || value === "speaker" || value === "grid" ? value : null;
}
