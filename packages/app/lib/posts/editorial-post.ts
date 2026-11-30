/**
 * Editorial posts are ordinary posts authored by ordinary user rows. These
 * helpers read only explicit account metadata. A missing marker means a post
 * is treated as a member post, never guessed from a username or caption.
 */

export const EDITORIAL_ACCOUNT_KIND = "editorial" as const;
export const AI_EDITORIAL_DISCLOSURE_LABEL = "AI-assisted editorial" as const;
export const COSMIC_ENTERTAINMENT_LABEL = "Astrology for entertainment" as const;

export const ZODIAC_SIGNS = [
  "aries",
  "taurus",
  "gemini",
  "cancer",
  "leo",
  "virgo",
  "libra",
  "scorpio",
  "sagittarius",
  "capricorn",
  "aquarius",
  "pisces",
] as const;

export type ZodiacSign = (typeof ZODIAC_SIGNS)[number];

export interface EditorialSourceAttribution {
  name: string;
  url?: string;
}

/**
 * Additive shape the feed projection can attach to a post or post author.
 * `accountKind` is the preferred client spelling. `account_kind` is accepted
 * so a raw SQL projection does not need a rename-only transform first.
 */
export interface EditorialMetadataCarrier {
  accountKind?: unknown;
  account_kind?: unknown;
  editorial?: unknown;
}

export interface EditorialPostContract extends EditorialMetadataCarrier {
  author?: EditorialMetadataCarrier | null;
}

export interface EditorialPostMetadata {
  channel?: string;
  zodiacSign?: ZodiacSign;
  source?: EditorialSourceAttribution;
}

export interface EditorialDisclosureData {
  disclosureLabel: typeof AI_EDITORIAL_DISCLOSURE_LABEL;
  entertainmentLabel: typeof COSMIC_ENTERTAINMENT_LABEL | null;
  source: {
    name: string;
    url?: string;
    text: string;
  } | null;
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function normalizedAccountKind(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function metadataRecord(value: unknown): Record<string, unknown> | null {
  const direct = record(value);
  if (!direct) return null;
  const nested = record(direct.editorial);
  return nested ?? direct;
}

function explicitEditorialMarker(value: unknown): boolean {
  if (value === true) return true;
  const carrier = record(value);
  if (!carrier) return false;
  if (
    normalizedAccountKind(carrier.accountKind) === EDITORIAL_ACCOUNT_KIND ||
    normalizedAccountKind(carrier.account_kind) === EDITORIAL_ACCOUNT_KIND
  ) {
    return true;
  }
  const editorial = carrier.editorial;
  if (editorial === true) return true;
  const metadata = record(editorial);
  if (!metadata) return false;
  return (
    normalizedAccountKind(metadata.accountKind) === EDITORIAL_ACCOUNT_KIND ||
    normalizedAccountKind(metadata.account_kind) === EDITORIAL_ACCOUNT_KIND
  );
}

/** True only for an explicit editorial account marker on a post or its author. */
export function isEditorialPost(post: unknown): boolean {
  const row = record(post);
  if (!row) return false;
  return explicitEditorialMarker(row) || explicitEditorialMarker(row.author);
}

/** True for member rows and discovery rows carrying the same account marker. */
export function isEditorialAccount(account: unknown): boolean {
  return explicitEditorialMarker(account);
}

/** Stable author identity for mute filtering. Missing ids never match. */
export function editorialAuthorId(post: unknown): string | null {
  const row = record(post);
  if (!row) return null;
  const author = record(row.author);
  const value = author?.id ?? row.author_id ?? row.authorId;
  if (value === null || value === undefined) return null;
  const id = String(value).trim();
  return id.length > 0 && id !== "0" ? id : null;
}

export function normalizeZodiacSign(value: unknown): ZodiacSign | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return (ZODIAC_SIGNS as readonly string[]).includes(normalized)
    ? (normalized as ZodiacSign)
    : null;
}

function normalizedName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return normalized.length > 0 ? normalized : null;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function readMetadata(post: unknown): EditorialPostMetadata {
  const row = record(post);
  if (!row) return {};
  const candidates = [
    metadataRecord(row.editorial),
    metadataRecord(record(row.author)?.editorial),
  ].filter((value): value is Record<string, unknown> => value !== null);

  for (const metadata of candidates) {
    const channel =
      normalizedName(metadata.channel) ??
      normalizedName(metadata.lane) ??
      normalizedName(metadata.slug) ??
      normalizedName(metadata.account);
    const zodiacSign =
      normalizeZodiacSign(metadata.zodiacSign) ??
      normalizeZodiacSign(metadata.zodiac_sign);
    const sourceRow = record(metadata.source);
    const sourceName =
      nonEmptyString(sourceRow?.name) ??
      nonEmptyString(metadata.sourceName) ??
      nonEmptyString(metadata.source_name);
    const sourceUrl =
      typeof sourceRow?.url === "string" && sourceRow.url.trim().length > 0
        ? sourceRow.url.trim()
        : typeof metadata.sourceUrl === "string" && metadata.sourceUrl.trim().length > 0
          ? metadata.sourceUrl.trim()
          : typeof metadata.source_url === "string" && metadata.source_url.trim().length > 0
            ? metadata.source_url.trim()
            : undefined;

    if (channel || zodiacSign || sourceName) {
      return {
        ...(channel ? { channel } : {}),
        ...(zodiacSign ? { zodiacSign } : {}),
        ...(sourceName
          ? { source: { name: sourceName, ...(sourceUrl ? { url: sourceUrl } : {}) } }
          : {}),
      };
    }
  }
  return {};
}

export function isCosmicEditorialPost(
  post: unknown,
  isEditorial: (post: unknown) => boolean = isEditorialPost,
): boolean {
  if (!isEditorial(post)) return false;
  const channel = readMetadata(post).channel;
  return channel === "cosmic" || channel === "astrology";
}

/** The sign attached to a Cosmic post, or null when it is not sign-specific. */
export function cosmicPostZodiacSign(post: unknown): ZodiacSign | null {
  return readMetadata(post).zodiacSign ?? null;
}

/**
 * Pick the one Cosmic post Home may use for a feed load. A valid member sign
 * wins over input rank. Without a matching sign, input rank decides and the
 * result is still capped at one.
 */
export function selectCosmicPostForHome<Post>(input: {
  memberZodiacSign?: string | null;
  posts: readonly Post[];
  isEditorial?: (post: Post) => boolean;
}): Post | null {
  const isEditorial = input.isEditorial ?? isEditorialPost;
  const cosmic = input.posts.filter((post) =>
    isCosmicEditorialPost(post, (value) => isEditorial(value as Post)),
  );
  if (cosmic.length === 0) return null;
  const memberSign = normalizeZodiacSign(input.memberZodiacSign);
  if (memberSign) {
    const ownSign = cosmic.find(
      (post) => cosmicPostZodiacSign(post) === memberSign,
    );
    if (ownSign) return ownSign;
  }
  return cosmic[0] ?? null;
}

/** Render-ready disclosure data for native and web post cards. */
export function editorialDisclosureForPost(
  post: unknown,
  isEditorial: (post: unknown) => boolean = isEditorialPost,
): EditorialDisclosureData | null {
  if (!isEditorial(post)) return null;
  const metadata = readMetadata(post);
  const source = metadata.source;
  return {
    disclosureLabel: AI_EDITORIAL_DISCLOSURE_LABEL,
    entertainmentLabel: isCosmicEditorialPost(post, isEditorial)
      ? COSMIC_ENTERTAINMENT_LABEL
      : null,
    source: source
      ? {
          name: source.name,
          ...(source.url ? { url: source.url } : {}),
          text: `Source: ${source.name}`,
        }
      : null,
  };
}
