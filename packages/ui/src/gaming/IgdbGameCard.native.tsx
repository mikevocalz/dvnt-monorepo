import {
  Image as ExpoImage,
  type ImageContentFit,
} from "expo-image";
import {
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  IGDB_ATTRIBUTION_TEXT,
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

const colors = {
  ink: "#02030A",
  surface: "rgba(255,255,255,0.045)",
  surface2: "rgba(255,255,255,0.09)",
  hairline: "rgba(255,255,255,0.12)",
  cyan: "#34A2DF",
  violet: "#8A40CF",
  text: "#FFFFFF",
  dim: "rgba(255,255,255,0.68)",
  faint: "rgba(255,255,255,0.48)",
} as const;

function chipStyle(accent: "cyan" | "violet") {
  return {
    borderColor: accent === "cyan" ? "rgba(52,162,223,0.42)" : "rgba(138,64,207,0.48)",
    backgroundColor: accent === "cyan" ? "rgba(52,162,223,0.13)" : "rgba(138,64,207,0.16)",
  } as const;
}

export function IgdbGameCover({ game, image, size = "large", testID }: IgdbGameCoverProps) {
  const compact = size === "compact";
  return (
    <View
      testID={testID}
      accessibilityRole="image"
      accessibilityLabel={image ? image.alt || igdbCoverAccessibilityLabel(game) : `${game.title} cover art unavailable`}
      style={[
        styles.coverFrame,
        compact ? styles.coverCompact : styles.coverLarge,
      ]}
    >
      {image ? (
        <ExpoImage
          source={{ uri: image.url }}
          style={styles.coverImage}
          contentFit={"cover" as ImageContentFit}
          transition={120}
        />
      ) : (
        <View style={styles.coverFallback}>
          <Text style={styles.coverFallbackText}>
            {game.title.trim().charAt(0).toUpperCase() || "?"}
          </Text>
        </View>
      )}
    </View>
  );
}

export function IgdbPlatformList({ platforms = [], testID }: IgdbPlatformListProps) {
  if (platforms.length === 0) return null;
  return (
    <View testID={testID} accessibilityLabel={`Platforms: ${platforms.join(", ")}`} style={styles.chipRow}>
      {platforms.map((platform) => (
        <View key={platform} style={[styles.chip, chipStyle("cyan")]}>
          <Text style={styles.chipText}>{platform}</Text>
        </View>
      ))}
    </View>
  );
}

export function IgdbGenreList({ genres = [], testID }: IgdbGenreListProps) {
  if (genres.length === 0) return null;
  return (
    <View testID={testID} accessibilityLabel={`Genres: ${genres.join(", ")}`} style={styles.chipRow}>
      {genres.map((genre) => (
        <View key={genre} style={[styles.chip, chipStyle("violet")]}>
          <Text style={styles.chipText}>{genre}</Text>
        </View>
      ))}
    </View>
  );
}

export function IgdbReleaseCountdown({ releaseDate, compact = false, testID }: IgdbReleaseCountdownProps) {
  const countdown = useIgdbReleaseCountdown(releaseDate);
  if (!countdown) return null;
  return (
    <View testID={testID} accessibilityLabel={countdown.accessibilityLabel} style={styles.releaseRow}>
      <View style={[styles.releaseDot, countdown.status === "released" ? styles.releasedDot : styles.upcomingDot]} />
      <Text numberOfLines={compact ? 1 : 2} style={styles.releaseText}>
        {countdown.text}
      </Text>
    </View>
  );
}

export function IgdbGameDescription({ summary, compact = false, testID }: IgdbGameDescriptionProps) {
  if (!summary) return null;
  return (
    <Text testID={testID} numberOfLines={compact ? 2 : 4} style={styles.description}>
      {summary}
    </Text>
  );
}

export function IgdbScreenshotGallery({ game, screenshots, testID }: IgdbScreenshotGalleryProps) {
  if (screenshots.length === 0) return null;
  return (
    <ScrollView
      testID={testID}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel={`${game.title} screenshot gallery, ${screenshots.length} ${screenshots.length === 1 ? "image" : "images"}`}
      contentContainerStyle={styles.galleryContent}
      style={styles.gallery}
    >
      {screenshots.map((screenshot, index) => (
        <View
          key={screenshot.url}
          accessibilityRole="image"
          accessibilityLabel={screenshot.alt || igdbScreenshotAccessibilityLabel(game, index, screenshots.length)}
          style={styles.screenshotFrame}
        >
          <ExpoImage
            source={{ uri: screenshot.url }}
            style={styles.screenshotImage}
            contentFit="cover"
            transition={120}
          />
        </View>
      ))}
    </ScrollView>
  );
}

export function IgdbAttributionLink({ game, compact = false, testID }: IgdbAttributionLinkProps) {
  const openAttribution = () => {
    void Linking.openURL(game.attribution.url).catch(() => {});
  };

  return (
    <View testID={testID} style={[styles.attributionBlock, compact && styles.attributionBlockCompact]}>
      <Text numberOfLines={compact ? 1 : 2} style={[styles.attributionText, compact && styles.attributionTextCompact]}>
        {IGDB_ATTRIBUTION_TEXT}
      </Text>
      {!compact ? (
        <Text style={styles.rightsText}>{game.attribution.rightsNote}</Text>
      ) : null}
      <Pressable
        onPress={openAttribution}
        accessibilityRole="link"
        accessibilityLabel={igdbAttributionAccessibilityLabel(game)}
        hitSlop={8}
        style={({ pressed }) => [styles.attributionLink, compact && styles.attributionLinkCompact, pressed && styles.pressed]}
      >
        <Text numberOfLines={1} style={styles.attributionLinkText}>{game.attribution.linkText}</Text>
      </Pressable>
    </View>
  );
}

/**
 * Rich IGDB game presentation for editorial posts. The component consumes
 * server-supplied metadata only. It does not fetch or expand game data.
 */
export function IgdbGameCard({ game, variant = "detail", testID }: IgdbGameCardProps) {
  const compact = variant === "compact";
  const media = igdbMediaForDisplay(game);
  const screenshots = compact ? [] : media.screenshots.slice(0, variant === "feed" ? 4 : 8);
  const platforms = game.platforms?.slice(0, compact ? 2 : 4) ?? [];
  const genres = game.genres?.slice(0, compact ? 1 : 3) ?? [];

  return (
    <View
      testID={testID}
      accessibilityLabel={`IGDB game information for ${game.title}`}
      style={[styles.card, compact && styles.cardCompact]}
    >
      <View style={styles.headerRow}>
        <View style={styles.kickerBadge}>
          <Text style={styles.kickerText}>IGDB</Text>
        </View>
        <Text numberOfLines={compact ? 1 : 2} style={[styles.title, compact && styles.titleCompact]}>
          {game.title}
        </Text>
      </View>

      <View style={styles.mainRow}>
        <IgdbGameCover game={game} image={media.cover} size={compact ? "compact" : "large"} />
        <View style={[styles.copyColumn, compact && styles.copyColumnCompact]}>
          <IgdbReleaseCountdown releaseDate={game.releaseDate} compact={compact} />
          <IgdbPlatformList platforms={platforms} />
          <IgdbGenreList genres={genres} />
          {!compact ? <IgdbGameDescription summary={game.summary} compact={variant === "feed"} /> : null}
        </View>
      </View>

      {screenshots.length > 0 ? <IgdbScreenshotGallery game={game} screenshots={screenshots} /> : null}
      <IgdbAttributionLink game={game} compact={compact} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface,
    padding: 14,
    gap: 12,
  },
  cardCompact: {
    height: IGDB_COMPACT_CARD_HEIGHT,
    overflow: "hidden",
    padding: 8,
    gap: 4,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  kickerBadge: {
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(52,162,223,0.5)",
    backgroundColor: "rgba(52,162,223,0.14)",
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  kickerText: {
    color: colors.cyan,
    fontSize: 10,
    fontWeight: "800",
    letterSpacing: 1.1,
  },
  title: {
    color: colors.text,
    flex: 1,
    fontSize: 17,
    fontWeight: "800",
    lineHeight: 21,
  },
  titleCompact: {
    fontSize: 15,
    lineHeight: 19,
  },
  mainRow: {
    flexDirection: "row",
    gap: 12,
    alignItems: "flex-start",
  },
  copyColumn: {
    flex: 1,
    gap: 7,
    minWidth: 0,
  },
  copyColumnCompact: {
    gap: 5,
    maxHeight: 64,
    overflow: "hidden",
  },
  coverFrame: {
    overflow: "hidden",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface2,
    flexShrink: 0,
  },
  coverCompact: {
    width: 48,
    height: 64,
  },
  coverLarge: {
    width: 86,
    height: 114,
  },
  coverImage: {
    width: "100%",
    height: "100%",
  },
  coverFallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(52,162,223,0.16)",
  },
  coverFallbackText: {
    color: "rgba(255,255,255,0.72)",
    fontSize: 18,
    fontWeight: "900",
  },
  chipRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 5,
  },
  chip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  chipText: {
    color: colors.text,
    fontSize: 10,
    fontWeight: "700",
  },
  releaseRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  releaseDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  upcomingDot: {
    backgroundColor: colors.cyan,
  },
  releasedDot: {
    backgroundColor: colors.violet,
  },
  releaseText: {
    color: colors.text,
    flex: 1,
    fontSize: 12,
    fontWeight: "700",
  },
  description: {
    color: colors.dim,
    fontSize: 13,
    lineHeight: 18,
  },
  gallery: {
    marginHorizontal: -2,
  },
  galleryContent: {
    gap: 8,
    paddingHorizontal: 2,
  },
  screenshotFrame: {
    width: 210,
    height: 118,
    overflow: "hidden",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.hairline,
    backgroundColor: colors.surface2,
  },
  screenshotImage: {
    width: "100%",
    height: "100%",
  },
  attributionBlock: {
    borderTopWidth: 1,
    borderTopColor: colors.hairline,
    paddingTop: 9,
    gap: 3,
  },
  attributionBlockCompact: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingTop: 5,
    minHeight: 33,
  },
  attributionText: {
    color: colors.dim,
    fontSize: 11,
    fontWeight: "600",
  },
  attributionTextCompact: {
    flex: 1,
    minWidth: 0,
  },
  rightsText: {
    color: colors.faint,
    fontSize: 10,
    lineHeight: 14,
  },
  attributionLink: {
    alignSelf: "flex-start",
    minHeight: 32,
    justifyContent: "center",
  },
  attributionLinkCompact: {
    flexShrink: 0,
    minHeight: 28,
  },
  attributionLinkText: {
    color: colors.cyan,
    fontSize: 12,
    fontWeight: "800",
    textDecorationLine: "underline",
  },
  pressed: {
    opacity: 0.72,
  },
});
