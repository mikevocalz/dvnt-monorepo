import type { IgdbGameCardData, IgdbGameImage } from "./igdb-game-card-data";

export type IgdbGameCardVariant = "compact" | "feed" | "detail";

export interface IgdbGameCardProps {
  game: IgdbGameCardData;
  variant?: IgdbGameCardVariant;
  testID?: string;
}

export interface IgdbGameCoverProps {
  game: IgdbGameCardData;
  /** Omit image to render the licensed-media fallback instead of an unconfirmed asset. */
  image?: IgdbGameImage;
  size?: "compact" | "large";
  testID?: string;
}

export interface IgdbScreenshotGalleryProps {
  game: IgdbGameCardData;
  screenshots: IgdbGameImage[];
  testID?: string;
}

export interface IgdbReleaseCountdownProps {
  releaseDate?: string;
  compact?: boolean;
  testID?: string;
}

export interface IgdbPlatformListProps {
  platforms?: string[];
  testID?: string;
}

export interface IgdbGenreListProps {
  genres?: string[];
  testID?: string;
}

export interface IgdbGameDescriptionProps {
  summary?: string;
  compact?: boolean;
  testID?: string;
}

export interface IgdbAttributionLinkProps {
  game: IgdbGameCardData;
  compact?: boolean;
  testID?: string;
}
