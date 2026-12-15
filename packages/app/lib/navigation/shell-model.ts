/**
 * What the shell shows, decided in one place: which primary surface is on
 * screen, where the Menu button lives, and which destination is selected.
 * Pure — the layouts and the rail only render the answer.
 */
import type { AdaptiveNavigationPlacement } from "./adaptive-navigation.ts";

export type ShellPlatform = "native" | "web";

export interface ShellSurfaces {
  /** The NativeTabs bar. Never drawn on web, which has its own tab bar. */
  readonly tabBar: boolean;
  /** The native right rail. */
  readonly rail: boolean;
  /** Where the Menu button goes; `null` when there is no drawer to open. */
  readonly menu: "header" | "rail" | null;
}

/**
 * Applies a placement to a platform. On native exactly one of `tabBar` and
 * `rail` is true: two primary navigations on screen means two selected
 * states and two Create buttons.
 */
export function shellSurfaces({
  placement,
  platform,
  hasDrawer,
}: {
  placement: Pick<AdaptiveNavigationPlacement, "rail" | "menuInRail">;
  platform: ShellPlatform;
  /** False for signed-out visitors, who have no drawer. */
  hasDrawer: boolean;
}): ShellSurfaces {
  if (platform === "web") {
    return { tabBar: false, rail: false, menu: hasDrawer ? "header" : null };
  }
  const rail = placement.rail;
  return {
    tabBar: !rail,
    rail,
    menu: !hasDrawer ? null : rail && placement.menuInRail ? "rail" : "header",
  };
}

/**
 * Which of the two Menu buttons is drawn. The header and the rail both ask
 * here, so a tablet never shows two.
 */
export function menuButtons(surfaces: Pick<ShellSurfaces, "menu">): {
  readonly header: boolean;
  readonly rail: boolean;
} {
  return { header: surfaces.menu === "header", rail: surfaces.menu === "rail" };
}

/** What the Menu button says, wherever it is drawn. */
export function menuButtonLabel(attentionCount: number): string {
  return attentionCount > 0
    ? `Menu, ${attentionCount} items need your attention`
    : "Menu";
}

interface SelectableEntry<Id extends string> {
  readonly id: Id;
  readonly path: string;
  /** Selected only on its own path, never on a descendant. */
  readonly exact?: boolean;
}

/**
 * The single entry the current path belongs to, or `null`.
 *
 * An entry matches its own path and, unless `exact`, anything beneath it, so
 * `/events/42` selects Events. When several match, the deepest wins —
 * `/feed/search` is Search, not Home. `/` only ever matches itself.
 *
 * expo-router's `usePathname()` omits `(group)` segments while hrefs keep
 * them, so both sides are compared with groups removed. `[param]` segments
 * match any one segment.
 */
export function selectedEntryId<Id extends string>(
  pathname: string,
  entries: readonly SelectableEntry<Id>[],
): Id | null {
  const current = segments(pathname);
  let selected: Id | null = null;
  let depth = -1;
  for (const entry of entries) {
    const pattern = segments(entry.path);
    if (pattern.length > current.length) continue;
    if (pattern.length < current.length && (entry.exact || pattern.length === 0)) {
      continue;
    }
    const matches = pattern.every((segment, i) =>
      segment.startsWith("[") ? current[i] !== undefined : segment === current[i],
    );
    if (matches && pattern.length > depth) {
      selected = entry.id;
      depth = pattern.length;
    }
  }
  return selected;
}

function segments(path: string): string[] {
  const clean = path.split(/[?#]/)[0] ?? "";
  return clean
    .split("/")
    .filter((segment) => segment !== "" && !/^\(.*\)$/.test(segment));
}

/** Positive whole counts by entry id; zero, negative and non-finite are dropped. */
export function navigationBadges<Id extends string, Key extends string>(
  entries: readonly { readonly id: Id; readonly badge?: Key }[],
  values: Readonly<Partial<Record<Key, number | null | undefined>>>,
): Readonly<Partial<Record<Id, number>>> {
  const badges: Partial<Record<Id, number>> = {};
  for (const { id, badge } of entries) {
    if (!badge) continue;
    const count = values[badge];
    if (typeof count === "number" && Number.isFinite(count) && count >= 1) {
      badges[id] = Math.floor(count);
    }
  }
  return badges;
}
