import type { IgdbGame } from "./igdb-api.ts";
import { igdbGameFactsSchema, type IgdbGameFacts, type IgdbMediaReference, type IgdbReleaseDateFact } from "../schemas.ts";

const MEDIA_RIGHTS_STATUS = "metadata-only-asset-rights-review-required" as const;

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function referenceId(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) return value;
  const id = asRecord(value).id;
  return typeof id === "number" && Number.isInteger(id) && id > 0 ? id : undefined;
}

function referenceName(value: unknown): string | undefined {
  const name = asRecord(value).name;
  return typeof name === "string" && name.trim().length > 0 ? name.trim() : undefined;
}

function referenceNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map(referenceName).filter((name): name is string => Boolean(name)))];
}

function companyNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((entry) => referenceName(asRecord(entry).company)).filter((name): name is string => Boolean(name)))];
}

function isoFromIgdbTimestamp(value: unknown): string | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  const milliseconds = value > 1_000_000_000_000 ? value : value * 1000;
  const date = new Date(milliseconds);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function validImageId(value: unknown): string | undefined {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{3,120}$/.test(value) ? value : undefined;
}

function mediaUrl(record: Record<string, unknown>, imageId: string | undefined): string | undefined {
  const rawUrl = record.url;
  if (typeof rawUrl === "string") {
    if (rawUrl.startsWith("https://")) return rawUrl;
    if (rawUrl.startsWith("//")) return `https:${rawUrl}`;
  }
  return imageId ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${imageId}.jpg` : undefined;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function mediaReference(kind: IgdbMediaReference["kind"], value: unknown): IgdbMediaReference | undefined {
  const record = asRecord(value);
  const igdbId = referenceId(value);
  const imageId = validImageId(record.image_id);
  const videoId = typeof record.video_id === "string" && record.video_id.trim() ? record.video_id.trim() : undefined;
  const name = referenceName(value);
  if (!igdbId && !imageId && !videoId) return undefined;
  const output: IgdbMediaReference = {
    kind,
    igdbId,
    imageId,
    videoId,
    name,
    url: kind === "video" ? undefined : mediaUrl(record, imageId),
    width: positiveInteger(record.width),
    height: positiveInteger(record.height),
    rightsStatus: MEDIA_RIGHTS_STATUS,
  };
  return output;
}

function mediaReferences(game: IgdbGame): IgdbMediaReference[] {
  const entries: IgdbMediaReference[] = [];
  const cover = mediaReference("cover", game.cover);
  if (cover) entries.push(cover);
  for (const value of Array.isArray(game.screenshots) ? game.screenshots : []) {
    const reference = mediaReference("screenshot", value);
    if (reference) entries.push(reference);
  }
  for (const value of Array.isArray(game.artworks) ? game.artworks : []) {
    const reference = mediaReference("artwork", value);
    if (reference) entries.push(reference);
  }
  for (const value of Array.isArray(game.videos) ? game.videos : []) {
    const reference = mediaReference("video", value);
    if (reference) entries.push(reference);
  }
  return entries.slice(0, 30);
}

function releaseDateFacts(game: IgdbGame): IgdbReleaseDateFact[] {
  if (!Array.isArray(game.release_dates)) return [];
  return game.release_dates.flatMap((value): IgdbReleaseDateFact[] => {
    const record = asRecord(value);
    const date = isoFromIgdbTimestamp(record.date);
    const human = typeof record.human === "string" && record.human.trim() ? record.human.trim() : undefined;
    const platformName = referenceName(record.platform);
    if (!date && !human) return [];
    return [{
      igdbId: referenceId(value),
      date,
      human,
      platformName,
    }];
  }).slice(0, 30);
}

function ratingValue(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value * 10) / 10 : undefined;
}

function ratingCount(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

export function buildIgdbGameFacts(game: IgdbGame): IgdbGameFacts {
  const ratings = {
    user: ratingValue(game.rating),
    userCount: ratingCount(game.rating_count),
    aggregated: ratingValue(game.aggregated_rating),
    aggregatedCount: ratingCount(game.aggregated_rating_count),
    total: ratingValue(game.total_rating),
    totalCount: ratingCount(game.total_rating_count),
  };
  const hasRatings = Object.values(ratings).some((value) => value !== undefined);
  return igdbGameFactsSchema.parse({
    kind: "igdb-game",
    igdbId: game.id,
    slug: game.slug,
    name: game.name,
    url: game.url?.startsWith("https://") ? game.url : undefined,
    firstReleaseAt: isoFromIgdbTimestamp(game.first_release_date),
    releaseDates: releaseDateFacts(game),
    platforms: referenceNames(game.platforms),
    genres: referenceNames(game.genres),
    gameModes: referenceNames(game.game_modes),
    themes: referenceNames(game.themes),
    franchises: referenceNames(game.franchises),
    collections: referenceNames(game.collections),
    companies: companyNames(game.involved_companies),
    ratings: hasRatings ? ratings : undefined,
    media: mediaReferences(game),
    attributionRequired: true,
    rights: {
      productionAuthorizationDate: "2026-11-30",
      partnershipStatus: "waitlisted-not-final",
      dataDumps: "disabled-until-formal-access",
      mediaUse: "rights-conscious-asset-review-required",
    },
  });
}

function mediaCount(facts: IgdbGameFacts, kind: IgdbMediaReference["kind"]): number {
  return facts.media.filter((entry) => entry.kind === kind).length;
}

export function igdbGameFactsText(facts: IgdbGameFacts): string {
  const lines = [
    `IGDB ID: ${facts.igdbId}`,
    facts.slug ? `Slug: ${facts.slug}` : undefined,
    facts.firstReleaseAt ? `First release date: ${facts.firstReleaseAt.slice(0, 10)}` : undefined,
    facts.releaseDates.length > 0 ? `Release dates: ${facts.releaseDates.map((entry) => [entry.human ?? entry.date?.slice(0, 10), entry.platformName].filter(Boolean).join(" on ")).join("; ")}` : undefined,
    facts.ratings?.user !== undefined ? `IGDB user rating: ${facts.ratings.user.toFixed(1)}` : undefined,
    facts.ratings?.aggregated !== undefined ? `IGDB aggregated rating: ${facts.ratings.aggregated.toFixed(1)}` : undefined,
    facts.ratings?.total !== undefined ? `IGDB total rating: ${facts.ratings.total.toFixed(1)}` : undefined,
    facts.platforms.length > 0 ? `Platforms: ${facts.platforms.join(", ")}` : undefined,
    facts.genres.length > 0 ? `Genres: ${facts.genres.join(", ")}` : undefined,
    facts.gameModes.length > 0 ? `Game modes: ${facts.gameModes.join(", ")}` : undefined,
    facts.themes.length > 0 ? `Themes: ${facts.themes.join(", ")}` : undefined,
    facts.franchises.length > 0 ? `Franchises: ${facts.franchises.join(", ")}` : undefined,
    facts.collections.length > 0 ? `Collections: ${facts.collections.join(", ")}` : undefined,
    facts.companies.length > 0 ? `Companies: ${facts.companies.join(", ")}` : undefined,
    `Media references: ${mediaCount(facts, "cover")} cover, ${mediaCount(facts, "screenshot")} screenshots, ${mediaCount(facts, "artwork")} artworks, ${mediaCount(facts, "video")} videos.`,
    "Rights note: cover, screenshot, artwork and video references are metadata signals, not permission to republish those assets.",
    "Representation, identity, historical significance, sales, player counts, awards and review-consensus claims are not established by IGDB metadata.",
  ].filter((line): line is string => line !== undefined);
  return lines.join("\n");
}
