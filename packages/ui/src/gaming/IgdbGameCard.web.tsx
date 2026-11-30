import { useId, useRef } from "react";
import {
  IGDB_COMPACT_CARD_HEIGHT,
  igdbAttributionAccessibilityLabel,
  igdbCoverAccessibilityLabel,
  igdbMediaForDisplay,
  igdbScreenshotAccessibilityLabel,
} from "./igdb-game-card-data";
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
import { useIgdbReleaseCountdown } from "./use-igdb-release-countdown";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3FDCFF]";
const chipBase = "rounded-full border px-2 py-0.5 text-[10px] font-bold leading-4 text-white";

function testProps(testID?: string) {
  return testID ? { "data-testid": testID } : {};
}

export function IgdbGameCover({ game, image, size = "large", testID }: IgdbGameCoverProps) {
  const compact = size === "compact";
  const dimensions = compact ? { width: 48, height: 64 } : { width: 86, height: 114 };
  const label = image?.alt || igdbCoverAccessibilityLabel(game);

  return (
    <div
      {...testProps(testID)}
      className="shrink-0 overflow-hidden rounded-[10px] border border-white/15 bg-white/10"
      style={dimensions}
    >
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={image.url}
          alt={label}
          width={image.width ?? dimensions.width}
          height={image.height ?? dimensions.height}
          loading="lazy"
          decoding="async"
          draggable={false}
          className="block h-full w-full object-cover"
        />
      ) : (
        <div
          role="img"
          aria-label={`${game.title} cover art unavailable`}
          className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#34A2DF]/25 to-[#8A40CF]/30"
        >
          <span aria-hidden="true" className="text-lg font-black text-white/70">
            {game.title.trim().charAt(0).toUpperCase() || "?"}
          </span>
        </div>
      )}
    </div>
  );
}

export function IgdbPlatformList({ platforms = [], testID }: IgdbPlatformListProps) {
  if (platforms.length === 0) return null;
  return (
    <ul {...testProps(testID)} aria-label={`Platforms: ${platforms.join(", ")}`} className="flex min-h-0 flex-wrap gap-1">
      {platforms.map((platform) => (
        <li key={platform} className={`${chipBase} border-[#34A2DF]/45 bg-[#34A2DF]/15`}>
          {platform}
        </li>
      ))}
    </ul>
  );
}

export function IgdbGenreList({ genres = [], testID }: IgdbGenreListProps) {
  if (genres.length === 0) return null;
  return (
    <ul {...testProps(testID)} aria-label={`Genres: ${genres.join(", ")}`} className="flex min-h-0 flex-wrap gap-1">
      {genres.map((genre) => (
        <li key={genre} className={`${chipBase} border-[#8A40CF]/50 bg-[#8A40CF]/18`}>
          {genre}
        </li>
      ))}
    </ul>
  );
}

export function IgdbReleaseCountdown({ releaseDate, compact = false, testID }: IgdbReleaseCountdownProps) {
  const countdown = useIgdbReleaseCountdown(releaseDate);
  if (!countdown) return null;
  return (
    <div
      {...testProps(testID)}
      role="status"
      aria-label={countdown.accessibilityLabel}
      className="flex min-w-0 items-center gap-1.5"
    >
      <span
        aria-hidden="true"
        className={`h-[7px] w-[7px] shrink-0 rounded-full ${countdown.status === "released" ? "bg-[#8A40CF]" : "bg-[#34A2DF]"}`}
      />
      <span className={`min-w-0 text-xs font-bold text-white ${compact ? "truncate" : ""}`}>
        {countdown.text}
      </span>
    </div>
  );
}

export function IgdbGameDescription({ summary, compact = false, testID }: IgdbGameDescriptionProps) {
  if (!summary) return null;
  return (
    <p {...testProps(testID)} className={`text-[13px] leading-[18px] text-white/70 ${compact ? "line-clamp-2" : "line-clamp-4"}`}>
      {summary}
    </p>
  );
}

export function IgdbScreenshotGallery({ game, screenshots, testID }: IgdbScreenshotGalleryProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const galleryId = useId();
  if (screenshots.length === 0) return null;

  const scrollGallery = (direction: -1 | 1) => {
    scrollRef.current?.scrollBy({ left: direction * 232, behavior: "smooth" });
  };

  return (
    <section
      {...testProps(testID)}
      aria-roledescription="carousel"
      aria-label={`${game.title} screenshot gallery, ${screenshots.length} ${screenshots.length === 1 ? "image" : "images"}`}
      className="min-w-0"
    >
      <div className="mb-1.5 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-white/55">
          Screenshots
        </span>
        <div className="flex gap-1">
          <button
            type="button"
            aria-label="Previous screenshot"
            aria-controls={galleryId}
            onClick={() => scrollGallery(-1)}
            className={`min-h-8 rounded-lg border border-white/10 px-2 text-xs font-bold text-white ${focusRing}`}
          >
            ‹
          </button>
          <button
            type="button"
            aria-label="Next screenshot"
            aria-controls={galleryId}
            onClick={() => scrollGallery(1)}
            className={`min-h-8 rounded-lg border border-white/10 px-2 text-xs font-bold text-white ${focusRing}`}
          >
            ›
          </button>
        </div>
      </div>
      <div
        id={galleryId}
        ref={scrollRef}
        role="group"
        aria-label={`${game.title} screenshots`}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key === "ArrowLeft") {
            event.preventDefault();
            scrollGallery(-1);
          } else if (event.key === "ArrowRight") {
            event.preventDefault();
            scrollGallery(1);
          } else if (event.key === "Home") {
            event.preventDefault();
            scrollRef.current?.scrollTo({ left: 0, behavior: "smooth" });
          } else if (event.key === "End") {
            event.preventDefault();
            scrollRef.current?.scrollTo({ left: scrollRef.current.scrollWidth, behavior: "smooth" });
          }
        }}
        className={`flex gap-2 overflow-x-auto scroll-smooth pb-1 ${focusRing}`}
      >
        {screenshots.map((screenshot, index) => (
          <figure key={screenshot.url} className="m-0 h-[118px] w-[210px] shrink-0 overflow-hidden rounded-[10px] border border-white/15 bg-white/10">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={screenshot.url}
              alt={screenshot.alt || igdbScreenshotAccessibilityLabel(game, index, screenshots.length)}
              width={screenshot.width ?? 210}
              height={screenshot.height ?? 118}
              loading="lazy"
              decoding="async"
              draggable={false}
              className="block h-full w-full object-cover"
            />
          </figure>
        ))}
      </div>
    </section>
  );
}

export function IgdbAttributionLink({ game, compact = false, testID }: IgdbAttributionLinkProps) {
  return (
    <div
      {...testProps(testID)}
      className={`border-t border-white/15 pt-2 ${compact ? "flex min-h-8 items-center gap-2" : "space-y-1"}`}
    >
      <p className={`text-[11px] font-semibold text-white/65 ${compact ? "min-w-0 flex-1 truncate" : ""}`}>
        {game.attribution.text}
      </p>
      {!compact ? <p className="text-[10px] leading-3.5 text-white/45">{game.attribution.rightsNote}</p> : null}
      <a
        href={game.attribution.url}
        target="_blank"
        rel="noreferrer noopener"
        aria-label={igdbAttributionAccessibilityLabel(game)}
        className={`${compact ? "shrink-0" : "inline-flex"} min-h-8 items-center text-xs font-extrabold text-[#34A2DF] underline decoration-[#34A2DF]/60 underline-offset-2 ${focusRing}`}
      >
        {game.attribution.linkText}
      </a>
    </div>
  );
}

/** Rich IGDB game presentation. It renders supplied metadata only and never fetches game data. */
export function IgdbGameCard({ game, variant = "detail", testID }: IgdbGameCardProps) {
  const compact = variant === "compact";
  const media = igdbMediaForDisplay(game);
  const screenshots = compact ? [] : media.screenshots.slice(0, variant === "feed" ? 4 : 8);
  const platforms = game.platforms?.slice(0, compact ? 2 : 4) ?? [];
  const genres = game.genres?.slice(0, compact ? 1 : 3) ?? [];

  return (
    <article
      {...testProps(testID)}
      aria-label={`IGDB game information for ${game.title}`}
      className={`min-w-0 overflow-hidden rounded-2xl border border-white/15 bg-white/[0.045] ${compact ? "flex flex-col gap-1 p-2" : "flex flex-col gap-3 p-3.5"}`}
      style={compact ? { height: IGDB_COMPACT_CARD_HEIGHT } : undefined}
    >
      <div className="flex min-h-0 items-center gap-2">
        <span className="rounded-md border border-[#34A2DF]/50 bg-[#34A2DF]/15 px-1.5 py-0.5 text-[10px] font-black tracking-[0.11em] text-[#34A2DF]">
          IGDB
        </span>
        <h3 className={`min-w-0 flex-1 truncate font-extrabold text-white ${compact ? "text-[15px] leading-5" : "text-[17px] leading-6"}`}>
          {game.title}
        </h3>
      </div>

      <div className={`flex min-h-0 items-start ${compact ? "gap-2" : "gap-3"}`}>
        <IgdbGameCover game={game} image={media.cover} size={compact ? "compact" : "large"} />
        <div className={`flex min-w-0 flex-1 flex-col ${compact ? "gap-1 overflow-hidden" : "gap-2"}`}>
          <IgdbReleaseCountdown releaseDate={game.releaseDate} compact={compact} />
          <IgdbPlatformList platforms={platforms} />
          <IgdbGenreList genres={genres} />
          {!compact ? <IgdbGameDescription summary={game.summary} compact={variant === "feed"} /> : null}
        </div>
      </div>

      {screenshots.length > 0 ? <IgdbScreenshotGallery game={game} screenshots={screenshots} /> : null}
      <div className={compact ? "mt-auto min-h-0" : undefined}>
        <IgdbAttributionLink game={game} compact={compact} />
      </div>
    </article>
  );
}
