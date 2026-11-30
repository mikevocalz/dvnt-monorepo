/**
 * Typed, render-ready IGDB game card data plus tolerant derivation helpers.
 * This module is pure and platform-neutral. It never calls IGDB and never
 * reads credentials. Server-side editorial or projection code owns fetching.
 */

export const IGDB_ATTRIBUTION_TEXT = "Game data provided by IGDB" as const;
export const IGDB_ATTRIBUTION_LINK_TEXT = "View on IGDB.com" as const;
export const IGDB_MEDIA_RIGHTS_NOTE =
  "Game titles, cover art, and screenshots belong to their respective owners." as const;

export interface IgdbGameImage {
  url: string;
  alt?: string;
  width?: number;
  height?: number;
}

/**
 * Normalized data needed by the reusable card. Title and igdbUrl are the
 * minimum render contract. Every other field is additive so sparse editorial
 * metadata can still produce a useful, honest card.
 */
export interface IgdbGameCardData {
  title: string;
  igdbUrl: string;
  igdbId?: number;
  slug?: string;
  summary?: string;
  releaseDate?: string;
  cover?: IgdbGameImage;
  screenshots?: IgdbGameImage[];
  platforms?: string[];
  genres?: string[];
  /** Asset display is opt-in because image reuse rights are separate from metadata rights. */
  mediaRightsConfirmed?: boolean;
  attribution: {
    text: typeof IGDB_ATTRIBUTION_TEXT;
    linkText: typeof IGDB_ATTRIBUTION_LINK_TEXT;
    url: string;
    rightsNote: typeof IGDB_MEDIA_RIGHTS_NOTE;
  };
}

export interface IgdbReleaseCountdown {
  status: "upcoming" | "released";
  releaseDate: string;
  dateLabel: string;
  remainingMs: number;
  text: string;
  accessibilityLabel: string;
}

const GAME_KEYS = [
  "igdbGame",
  "igdb_game",
  "igdb",
  "gameCard",
  "game_card",
  "game",
] as const;

const CONTAINER_KEYS = [
  "metadata",
  "editorial",
  "postMetadata",
  "post_metadata",
  "sourceMetadata",
  "source_metadata",
  "content",
  "source",
] as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function firstRecord(...values: unknown[]): Record<string, unknown> | null {
  for (const value of values) {
    const found = record(value);
    if (found) return found;
  }
  return null;
}

function nonEmptyString(value: unknown, maxLength = 500): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return undefined;
  return normalized.slice(0, maxLength);
}

function firstString(...values: unknown[]): string | undefined {
  for (const value of values) {
    const found = nonEmptyString(value);
    if (found) return found;
  }
  return undefined;
}

function positiveInteger(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) return parsed;
  }
  return undefined;
}

function pick(obj: Record<string, unknown>, keys: readonly string[]): unknown {
  for (const key of keys) {
    if (obj[key] !== undefined && obj[key] !== null) return obj[key];
  }
  return undefined;
}

function isIgdbHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "igdb.com" || normalized === "www.igdb.com";
}

function normalizeIgdbUrl(value: unknown, slug?: string, igdbId?: number): string | undefined {
  const explicit = nonEmptyString(value, 2048);
  if (explicit) {
    try {
      const url = new URL(explicit);
      const gamePath = /^\/games\/[^/?#]+/.test(url.pathname);
      if ((url.protocol === "https:" || url.protocol === "http:") && gamePath && isIgdbHostname(url.hostname)) {
        url.protocol = "https:";
        return url.toString();
      }
    } catch {
      // Fall through to slug and id construction.
    }
  }
  if (slug) {
    const safeSlug = nonEmptyString(slug, 160);
    if (safeSlug) return `https://www.igdb.com/games/${encodeURIComponent(safeSlug)}`;
  }
  if (igdbId) return `https://www.igdb.com/games/${igdbId}`;
  return undefined;
}

function normalizeImageUrl(value: unknown, imageKind: "cover" | "screenshot"): string | undefined {
  let raw: unknown = value;
  const object = record(value);
  if (object) raw = pick(object, ["url", "imageUrl", "image_url", "src"]);
  let url = nonEmptyString(raw, 2048);

  if (!url && object) {
    const imageId = nonEmptyString(pick(object, ["image_id", "imageId"]), 160);
    if (imageId) {
      const size = imageKind === "cover" ? "t_cover_big" : "t_screenshot_big";
      url = `https://images.igdb.com/igdb/image/upload/${size}/${imageId}.jpg`;
    }
  }

  if (!url) return undefined;
  if (url.startsWith("//")) url = `https:${url}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return undefined;
    return parsed.toString();
  } catch {
    return undefined;
  }
}

function normalizeImage(value: unknown, imageKind: "cover" | "screenshot", fallbackAlt: string): IgdbGameImage | undefined {
  const object = record(value);
  const url = normalizeImageUrl(value, imageKind);
  if (!url) return undefined;
  const width = positiveInteger(object ? pick(object, ["width", "w"]) : undefined);
  const height = positiveInteger(object ? pick(object, ["height", "h"]) : undefined);
  const alt = firstString(object ? pick(object, ["alt", "altText", "alt_text", "label"]) : undefined) ?? fallbackAlt;
  return {
    url,
    alt,
    ...(width ? { width } : {}),
    ...(height ? { height } : {}),
  };
}

function normalizeImages(value: unknown, imageKind: "cover" | "screenshot", title: string, limit: number): IgdbGameImage[] {
  if (!Array.isArray(value)) return [];
  const output: IgdbGameImage[] = [];
  const seen = new Set<string>();
  for (const [index, entry] of value.entries()) {
    const image = normalizeImage(
      entry,
      imageKind,
      imageKind === "screenshot" ? `${title} screenshot ${index + 1}` : `${title} cover art`,
    );
    if (!image || seen.has(image.url)) continue;
    seen.add(image.url);
    output.push(image);
    if (output.length >= limit) break;
  }
  return output;
}

function referenceName(value: unknown): string | undefined {
  const direct = nonEmptyString(value, 120);
  if (direct) return direct;
  const object = record(value);
  if (!object) return undefined;
  return firstString(
    pick(object, ["abbreviation", "name", "title", "label", "slug"]),
  );
}

function normalizeNameList(value: unknown, limit = 8): string[] {
  if (!Array.isArray(value)) {
    const single = referenceName(value);
    return single ? [single] : [];
  }
  const output: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const name = referenceName(entry);
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    output.push(name);
    if (output.length >= limit) break;
  }
  return output;
}

function conciseDescription(value: unknown, maxLength = 280): string | undefined {
  const normalized = nonEmptyString(value, 2_000);
  if (!normalized) return undefined;
  if (normalized.length <= maxLength) return normalized;
  const clipped = normalized.slice(0, maxLength + 1);
  const sentenceEnd = Math.max(clipped.lastIndexOf(". "), clipped.lastIndexOf("! "), clipped.lastIndexOf("? "));
  if (sentenceEnd >= Math.floor(maxLength * 0.55)) return clipped.slice(0, sentenceEnd + 1);
  const wordEnd = clipped.lastIndexOf(" ");
  return `${clipped.slice(0, Math.max(wordEnd, Math.floor(maxLength * 0.8))).trimEnd()}…`;
}

function normalizeReleaseDate(value: unknown): string | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    const milliseconds = value < 10_000_000_000 ? value * 1000 : value;
    const date = new Date(milliseconds);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (/^\d+$/.test(trimmed)) return normalizeReleaseDate(Number(trimmed));
    const parsed = Date.parse(trimmed);
    return Number.isNaN(parsed) ? undefined : new Date(parsed).toISOString();
  }
  return undefined;
}

function parseBodyLines(body: string): Map<string, string> {
  const output = new Map<string, string>();
  for (const line of body.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim().toLowerCase();
    const value = line.slice(separator + 1).trim();
    if (key && value && !output.has(key)) output.set(key, value);
  }
  return output;
}

function truthyMediaRights(value: unknown): boolean {
  if (value === true) return true;
  const object = record(value);
  if (!object) return false;
  const direct = pick(object, [
    "mediaRightsConfirmed",
    "media_rights_confirmed",
    "assetRightsConfirmed",
    "asset_rights_confirmed",
  ]);
  if (direct === true) return true;
  const rights = record(object.rights);
  if (!rights) return false;
  return pick(rights, [
    "mediaConfirmed",
    "media_confirmed",
    "assetsConfirmed",
    "assets_confirmed",
    "coverAndScreenshotsConfirmed",
    "cover_and_screenshots_confirmed",
  ]) === true;
}

function igdbMediaEntries(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value)
    ? value.map(record).filter((entry): entry is Record<string, unknown> => entry !== null)
    : [];
}

function igdbMediaKind(value: unknown): string {
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function coverFromIgdbMedia(value: unknown): Record<string, unknown> | undefined {
  return igdbMediaEntries(value).find((entry) => igdbMediaKind(entry.kind) === "cover");
}

function screenshotsFromIgdbMedia(value: unknown): Record<string, unknown>[] {
  return igdbMediaEntries(value).filter((entry) => {
    const kind = igdbMediaKind(entry.kind);
    return kind === "screenshot" || kind === "artwork";
  });
}

function providerName(candidate: Record<string, unknown>): string | undefined {
  const direct = firstString(pick(candidate, ["provider", "sourceId", "source_id", "sourceName", "source_name", "source"]))?.toLowerCase();
  if (direct) return direct;
  const source = record(candidate.source);
  return firstString(source ? pick(source, ["provider", "id", "name"]) : undefined)?.toLowerCase();
}

function normalizeGame(candidate: Record<string, unknown>): IgdbGameCardData | null {
  const bodyText = firstString(pick(candidate, ["body", "text"]));
  const body = bodyText ? parseBodyLines(bodyText) : new Map<string, string>();

  const igdbId = positiveInteger(pick(candidate, ["igdbId", "igdb_id", "igdbGameId", "igdb_game_id"]))
    ?? positiveInteger(body.get("igdb id"));
  const explicitSlug = firstString(
    pick(candidate, ["igdbSlug", "igdb_slug", "igdbGameSlug", "igdb_game_slug"]),
  );
  const slug = explicitSlug ?? firstString(
    pick(candidate, ["slug"]),
    body.get("slug"),
  );
  const title = firstString(
    pick(candidate, ["title", "name", "gameTitle", "game_title", "igdbGameName", "igdb_game_name", "igdbGameTitle", "igdb_game_title"]),
  );
  const explicitUrl = normalizeIgdbUrl(
    pick(candidate, ["igdbUrl", "igdb_url", "igdbGameUrl", "igdb_game_url", "sourceUrl", "source_url", "url"]),
  );
  const provider = providerName(candidate);
  const hasIgdbIdentity = Boolean(igdbId || explicitSlug || explicitUrl || provider === "igdb");
  if (!hasIgdbIdentity) return null;
  const url = explicitUrl ?? normalizeIgdbUrl(undefined, slug, igdbId);

  if (!title || !url) return null;

  const releaseDate = normalizeReleaseDate(pick(candidate, [
    "releaseDate",
    "release_date",
    "firstReleaseDate",
    "first_release_date",
    "firstReleaseAt",
    "first_release_at",
  ]));
  const coverCandidate = pick(candidate, ["cover", "coverImage", "cover_image"]) ?? coverFromIgdbMedia(pick(candidate, ["igdbMedia", "igdb_media"]));
  const coverUrlCandidate = pick(candidate, ["coverUrl", "cover_url"]);
  const mediaRightsConfirmed = truthyMediaRights(candidate);
  const cover = mediaRightsConfirmed
    ? normalizeImage(coverCandidate ?? coverUrlCandidate, "cover", `${title} cover art`)
    : undefined;
  const screenshots = mediaRightsConfirmed
    ? normalizeImages(pick(candidate, ["screenshots", "screenshotUrls", "screenshot_urls"]) ?? screenshotsFromIgdbMedia(pick(candidate, ["igdbMedia", "igdb_media"])), "screenshot", title, 8)
    : [];

  const platformText = body.get("platforms");
  const genreText = body.get("genres");
  const platforms = normalizeNameList(pick(candidate, ["platforms", "platformNames", "platform_names"]));
  const genres = normalizeNameList(pick(candidate, ["genres", "genreNames", "genre_names"]));

  return {
    title,
    igdbUrl: url,
    ...(igdbId ? { igdbId } : {}),
    ...(slug ? { slug } : {}),
    ...(conciseDescription(pick(candidate, ["summary", "description", "shortDescription", "short_description"]))
      ? { summary: conciseDescription(pick(candidate, ["summary", "description", "shortDescription", "short_description"])) }
      : {}),
    ...(releaseDate ? { releaseDate } : {}),
    ...(cover ? { cover } : {}),
    screenshots,
    platforms: platforms.length > 0
      ? platforms
      : platformText
        ? platformText.split(",").map((value) => value.trim()).filter(Boolean).slice(0, 8)
        : [],
    genres: genres.length > 0
      ? genres
      : genreText
        ? genreText.split(",").map((value) => value.trim()).filter(Boolean).slice(0, 8)
        : [],
    ...(mediaRightsConfirmed ? { mediaRightsConfirmed: true } : {}),
    attribution: {
      text: IGDB_ATTRIBUTION_TEXT,
      linkText: IGDB_ATTRIBUTION_LINK_TEXT,
      url,
      rightsNote: IGDB_MEDIA_RIGHTS_NOTE,
    },
  };
}

function looksLikeGame(value: unknown): value is Record<string, unknown> {
  const object = record(value);
  if (!object) return false;
  const title = firstString(pick(object, ["title", "name", "gameTitle", "game_title", "igdbGameName", "igdb_game_name", "igdbGameTitle", "igdb_game_title"]));
  if (!title) return false;
  const explicitUrl = normalizeIgdbUrl(pick(object, ["igdbUrl", "igdb_url", "igdbGameUrl", "igdb_game_url", "sourceUrl", "source_url", "url"]));
  return Boolean(
    positiveInteger(pick(object, ["igdbId", "igdb_id", "igdbGameId", "igdb_game_id"])) ||
    firstString(pick(object, ["igdbSlug", "igdb_slug", "igdbGameSlug", "igdb_game_slug"])) ||
    explicitUrl ||
    providerName(object) === "igdb"
  );
}

function addCandidate(output: unknown[], seen: Set<object>, value: unknown) {
  const object = record(value);
  if (!object || seen.has(object)) return;
  seen.add(object);
  output.push(object);
}

function collectCandidates(root: unknown): unknown[] {
  const output: unknown[] = [];
  const seenObjects = new Set<object>();
  const visited = new Set<object>();

  function scanArray(values: unknown[]) {
    for (const entry of values) {
      const object = record(entry);
      if (!object) continue;
      const provider = providerName(object);
      const id = firstString(pick(object, ["id"]))?.toLowerCase();
      if (provider === "igdb" || id?.startsWith("igdb-") || looksLikeGame(object)) {
        addCandidate(output, seenObjects, object);
      }
      scan(object, 1);
    }
  }

  function scan(value: unknown, depth: number) {
    const object = record(value);
    if (!object || depth > 4 || visited.has(object)) return;
    visited.add(object);

    if (looksLikeGame(object)) addCandidate(output, seenObjects, object);

    for (const key of GAME_KEYS) {
      const nested = record(object[key]);
      if (nested) addCandidate(output, seenObjects, nested);
    }

    const sources = object.sources;
    if (Array.isArray(sources)) scanArray(sources);

    for (const key of CONTAINER_KEYS) {
      const nested = object[key];
      if (Array.isArray(nested)) scanArray(nested);
      else scan(nested, depth + 1);
    }
  }

  scan(root, 0);
  return output;
}

/**
 * Derive a valid card from a post, editorial metadata, a source row, or an
 * already normalized card. Returns null unless the game has a title and a
 * trustworthy IGDB identity. Missing optional data never invalidates the card.
 */
export function deriveIgdbGameCardData(input: unknown): IgdbGameCardData | null {
  for (const candidate of collectCandidates(input)) {
    const object = record(candidate);
    if (!object) continue;
    const normalized = normalizeGame(object);
    if (normalized) return normalized;
  }
  return null;
}

/** True only when input carries valid IGDB metadata. Non-IGDB posts stay on the existing path. */
export function hasRenderableIgdbGameCard(input: unknown): boolean {
  return deriveIgdbGameCardData(input) !== null;
}

/** Image display is explicit because metadata rights do not automatically confer asset reuse rights. */
export function igdbMediaForDisplay(game: IgdbGameCardData): {
  cover?: IgdbGameImage;
  screenshots: IgdbGameImage[];
} {
  if (game.mediaRightsConfirmed !== true) return { screenshots: [] };
  return {
    ...(game.cover ? { cover: game.cover } : {}),
    screenshots: Array.isArray(game.screenshots) ? game.screenshots : [],
  };
}

function utcDayKey(milliseconds: number): string {
  return new Date(milliseconds).toISOString().slice(0, 10);
}

/** Deterministic release date/countdown formatting. Invalid dates produce no countdown. */
export function igdbReleaseCountdownAt(
  releaseDate: string | number | Date | undefined | null,
  nowInput: number | Date = Date.now(),
): IgdbReleaseCountdown | null {
  if (releaseDate === undefined || releaseDate === null) return null;
  const releaseMs = releaseDate instanceof Date
    ? releaseDate.getTime()
    : typeof releaseDate === "number"
      ? (releaseDate < 10_000_000_000 ? releaseDate * 1000 : releaseDate)
      : Date.parse(releaseDate);
  const nowMs = nowInput instanceof Date ? nowInput.getTime() : nowInput;
  if (!Number.isFinite(releaseMs) || !Number.isFinite(nowMs)) return null;

  const release = new Date(releaseMs);
  const iso = release.toISOString();
  const dateLabel = new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(release);
  const remainingMs = Math.max(0, releaseMs - nowMs);

  if (remainingMs === 0) {
    const text = `Released ${dateLabel}`;
    return {
      status: "released",
      releaseDate: iso,
      dateLabel,
      remainingMs,
      text,
      accessibilityLabel: text,
    };
  }

  const totalMinutes = Math.ceil(remainingMs / 60_000);
  const days = Math.floor(totalMinutes / 1_440);
  const hours = Math.floor((totalMinutes % 1_440) / 60);
  const minutes = totalMinutes % 60;
  const duration = days > 0
    ? `${days}d ${hours}h`
    : hours > 0
      ? `${hours}h ${minutes}m`
      : `${Math.max(1, minutes)}m`;
  const today = utcDayKey(releaseMs) === utcDayKey(nowMs);
  const text = today ? `Releases today, in ${duration}` : `Releases in ${duration}`;

  return {
    status: "upcoming",
    releaseDate: iso,
    dateLabel,
    remainingMs,
    text,
    accessibilityLabel: `${text}, ${dateLabel}`,
  };
}

export function igdbAttributionAccessibilityLabel(game: Pick<IgdbGameCardData, "title">): string {
  return `View ${game.title} on IGDB.com`;
}

export function igdbCoverAccessibilityLabel(game: Pick<IgdbGameCardData, "title">): string {
  return `${game.title} cover art`;
}

export function igdbScreenshotAccessibilityLabel(
  game: Pick<IgdbGameCardData, "title">,
  index: number,
  count: number,
): string {
  return `${game.title} screenshot ${index + 1} of ${count}`;
}

/** Shared compact height reservation for masonry feeds on native and web. */
export const IGDB_COMPACT_CARD_HEIGHT = 148;

/** Added tile height only for posts with valid IGDB metadata. */
export function igdbMasonryHeightReservation(post: unknown): number {
  return hasRenderableIgdbGameCard(post) ? IGDB_COMPACT_CARD_HEIGHT : 0;
}
