/**
 * Platform-neutral fallback. Native and web builds resolve the sibling
 * implementations through the package subpath export.
 */
export type {
  IgdbAttributionLinkProps,
  IgdbGameCardProps,
  IgdbGameCardVariant,
  IgdbGameCoverProps,
  IgdbGameDescriptionProps,
  IgdbGenreListProps,
  IgdbPlatformListProps,
  IgdbReleaseCountdownProps,
  IgdbScreenshotGalleryProps,
} from "./IgdbGameCard.types";

import type {
  IgdbAttributionLinkProps,
  IgdbGameCardProps,
  IgdbGameCoverProps,
  IgdbGameDescriptionProps,
  IgdbGenreListProps,
  IgdbPlatformListProps,
  IgdbReleaseCountdownProps,
  IgdbScreenshotGalleryProps,
} from "./IgdbGameCard.types";

export function IgdbGameCard(_props: IgdbGameCardProps): null { return null; }
export function IgdbGameCover(_props: IgdbGameCoverProps): null { return null; }
export function IgdbScreenshotGallery(_props: IgdbScreenshotGalleryProps): null { return null; }
export function IgdbReleaseCountdown(_props: IgdbReleaseCountdownProps): null { return null; }
export function IgdbPlatformList(_props: IgdbPlatformListProps): null { return null; }
export function IgdbGenreList(_props: IgdbGenreListProps): null { return null; }
export function IgdbGameDescription(_props: IgdbGameDescriptionProps): null { return null; }
export function IgdbAttributionLink(_props: IgdbAttributionLinkProps): null { return null; }
