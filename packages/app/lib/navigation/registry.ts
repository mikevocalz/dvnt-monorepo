/**
 * The one list of primary destinations. The native tab bar, the native rail,
 * the web rail and the web tab bar all read it, so a destination cannot be
 * renamed, re-pointed or re-ordered on one surface and not the others.
 *
 * Every entry is something a shell already rendered before this file existed.
 * The drawer's rows stay in `features/navigation/drawer-destinations.ts`:
 * they are secondary destinations, and a test here keeps the two lists from
 * offering the same place twice on native.
 *
 * Pure data: icons are NAMES. Each surface maps the names to its own icon
 * components, which keeps this file loadable by `node --test`.
 */
import type { SFSymbol } from "sf-symbols-typescript";
import type { AndroidSymbol } from "expo-symbols";

/**
 * - `tab`      native bottom tabs (phones)
 * - `rail`     native right rail (tablets, foldables)
 * - `web-rail` web side rail (>= 768px)
 * - `web-tab`  web bottom tab bar (< 768px)
 */
export type NavSurface = "tab" | "rail" | "web-rail" | "web-tab";

export type NavBadgeKey = "activity" | "messages";

export type NavLucideIcon =
  | "Home"
  | "Calendar"
  | "Plus"
  | "BookOpen"
  | "Search"
  | "Heart"
  | "MessageCircle"
  | "Gamepad2"
  | "User";

export type NavDestinationId =
  | "home"
  | "events"
  | "create"
  | "blog"
  | "search"
  | "activity"
  | "messages"
  | "game-night"
  | "profile";

export interface NavDestination {
  readonly id: NavDestinationId;
  /** Visible label and accessibility name. */
  readonly label: string;
  /** `create` is the one action; every surface renders it as a button, not a tab. */
  readonly kind: "destination" | "create";
  /** Route name inside the `(tabs)` navigator, for entries that are tabs. */
  readonly tab?: "index" | "events" | "create" | "activity" | "profile";
  /** `null` where the platform has no such route. */
  readonly paths: {
    readonly mobile: string | null;
    readonly web: string | null;
  };
  /**
   * Selected only on its own path. Home's web path prefixes other
   * destinations' (`/feed/create`), which must not light Home.
   */
  readonly exact?: boolean;
  readonly surfaces: readonly NavSurface[];
  readonly icon: {
    readonly lucide: NavLucideIcon;
    /** SF Symbol pair for NativeTabs on iOS. */
    readonly sf?: { readonly default: SFSymbol; readonly selected: SFSymbol };
    /** Material Symbol for NativeTabs on Android. */
    readonly md?: AndroidSymbol;
  };
  readonly badge?: NavBadgeKey;
  /** `member`: a signed-out visitor gets the sign-in gate, which returns here. */
  readonly auth: "guest" | "member";
}

/** Order is display order on every surface. */
export const NAV_REGISTRY: readonly NavDestination[] = [
  {
    id: "home",
    label: "Home",
    kind: "destination",
    tab: "index",
    paths: { mobile: "/(protected)/(tabs)", web: "/feed" },
    exact: true,
    surfaces: ["tab", "rail", "web-rail", "web-tab"],
    icon: {
      lucide: "Home",
      sf: { default: "house", selected: "house.fill" },
      md: "home",
    },
    auth: "guest",
  },
  {
    id: "events",
    label: "Events",
    kind: "destination",
    tab: "events",
    paths: { mobile: "/(protected)/(tabs)/events", web: "/events" },
    surfaces: ["tab", "rail", "web-rail", "web-tab"],
    icon: {
      lucide: "Calendar",
      sf: { default: "calendar", selected: "calendar.badge.clock" },
      md: "calendar_month",
    },
    auth: "guest",
  },
  {
    id: "create",
    label: "Create",
    kind: "create",
    tab: "create",
    paths: { mobile: "/(protected)/(tabs)/create", web: "/feed/create" },
    surfaces: ["tab", "rail", "web-rail", "web-tab"],
    icon: { lucide: "Plus", sf: { default: "plus", selected: "plus" }, md: "add" },
    auth: "member",
  },
  {
    id: "blog",
    label: "Blog",
    kind: "destination",
    // Web-only editorial; there is no native route to send a rail item to.
    paths: { mobile: null, web: "/blog" },
    surfaces: ["web-rail"],
    icon: { lucide: "BookOpen" },
    auth: "guest",
  },
  {
    id: "search",
    label: "Search",
    kind: "destination",
    paths: { mobile: "/(protected)/search", web: "/feed/search" },
    surfaces: ["web-rail"],
    icon: { lucide: "Search" },
    auth: "member",
  },
  {
    id: "activity",
    label: "Activity",
    kind: "destination",
    tab: "activity",
    paths: { mobile: "/(protected)/(tabs)/activity", web: "/notifications" },
    surfaces: ["tab", "rail", "web-rail", "web-tab"],
    icon: {
      lucide: "Heart",
      sf: { default: "heart", selected: "heart.fill" },
      md: "favorite",
    },
    badge: "activity",
    auth: "member",
  },
  {
    id: "messages",
    label: "Messages",
    kind: "destination",
    paths: { mobile: "/(protected)/messages", web: "/feed/messages" },
    surfaces: ["web-rail"],
    icon: { lucide: "MessageCircle" },
    badge: "messages",
    auth: "member",
  },
  {
    id: "game-night",
    label: "Game Night",
    kind: "destination",
    paths: { mobile: "/(protected)/game-night", web: "/game-night" },
    surfaces: ["web-rail"],
    icon: { lucide: "Gamepad2" },
    auth: "member",
  },
  {
    id: "profile",
    label: "Profile",
    kind: "destination",
    tab: "profile",
    // The own-profile route. `/profile/{username}` is the other-member screen,
    // which redirects here for your own name: two URLs and a flicker per tap.
    paths: { mobile: "/(protected)/(tabs)/profile", web: "/feed/profile" },
    surfaces: ["tab", "rail", "web-rail", "web-tab"],
    icon: {
      lucide: "User",
      sf: { default: "person", selected: "person.fill" },
      md: "person",
    },
    auth: "member",
  },
];

/** Everything a surface lists, the Create action included, in display order. */
export function entriesFor(
  surface: NavSurface,
  registry: readonly NavDestination[] = NAV_REGISTRY,
): readonly NavDestination[] {
  return registry.filter((entry) => entry.surfaces.includes(surface));
}

/** The selectable destinations of a surface: its entries without Create. */
export function destinationsFor(
  surface: NavSurface,
  registry: readonly NavDestination[] = NAV_REGISTRY,
): readonly NavDestination[] {
  return entriesFor(surface, registry).filter(
    (entry) => entry.kind === "destination",
  );
}

/** The Create action of a surface, or `undefined` where it has none. */
export function createEntryFor(
  surface: NavSurface,
  registry: readonly NavDestination[] = NAV_REGISTRY,
): NavDestination | undefined {
  return entriesFor(surface, registry).find((entry) => entry.kind === "create");
}

/** `{ id, path }` pairs for `selectedEntryId`, skipping entries the platform lacks. */
export function selectablePaths(
  entries: readonly NavDestination[],
  platform: "mobile" | "web",
): readonly { id: NavDestinationId; path: string; exact?: boolean }[] {
  return entries.flatMap((entry) => {
    const path = entry.paths[platform];
    return path === null ? [] : [{ id: entry.id, path, exact: entry.exact }];
  });
}
