import { z } from "zod";
import { IgdbApiClient, type IgdbGame } from "../igdb-api.ts";
import { buildIgdbGameFacts } from "../igdb-metadata.ts";
import { sourceRegistryById } from "../registry.ts";
import { commercialLicenceAllowed, customLicence } from "../rights.ts";
import { AdapterConfigurationError, type AdapterFetchContext, type AdapterResult, type AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

function igdbReferenceName(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("name" in value)) return undefined;
  const name = (value as { name?: unknown }).name;
  return typeof name === "string" && name.trim() ? name : undefined;
}

function igdbReferenceNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map(igdbReferenceName).filter((name): name is string => name !== undefined);
}

function igdbReferenceCount(value: unknown): number {
  return Array.isArray(value) ? value.length : value === undefined ? 0 : 1;
}

function igdbCompanyNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => {
    if (typeof entry !== "object" || entry === null || !("company" in entry)) return undefined;
    return igdbReferenceName((entry as { company?: unknown }).company);
  }).filter((name): name is string => name !== undefined);
}

function igdbGameBody(game: IgdbGame): string {
  const platforms = igdbReferenceNames(game.platforms);
  const genres = igdbReferenceNames(game.genres);
  const modes = igdbReferenceNames(game.game_modes);
  const themes = igdbReferenceNames(game.themes);
  const franchises = igdbReferenceNames(game.franchises);
  const collections = igdbReferenceNames(game.collections);
  const companies = igdbCompanyNames(game.involved_companies);
  const lines = [
    `IGDB ID: ${game.id}`,
    game.slug ? `Slug: ${game.slug}` : undefined,
    game.storyline ? `Storyline: ${game.storyline}` : undefined,
    game.rating !== undefined ? `IGDB user rating: ${game.rating.toFixed(1)}` : undefined,
    game.aggregated_rating !== undefined ? `IGDB aggregated rating: ${game.aggregated_rating.toFixed(1)}` : undefined,
    game.total_rating !== undefined ? `IGDB total rating: ${game.total_rating.toFixed(1)}` : undefined,
    platforms.length ? `Platforms: ${platforms.join(", ")}` : undefined,
    genres.length ? `Genres: ${genres.join(", ")}` : undefined,
    modes.length ? `Game modes: ${modes.join(", ")}` : undefined,
    themes.length ? `Themes: ${themes.join(", ")}` : undefined,
    franchises.length ? `Franchises: ${franchises.join(", ")}` : undefined,
    collections.length ? `Collections: ${collections.join(", ")}` : undefined,
    companies.length ? `Companies: ${companies.join(", ")}` : undefined,
    `Media references: ${igdbReferenceCount(game.cover)} cover, ${igdbReferenceCount(game.screenshots)} screenshots, ${igdbReferenceCount(game.artworks)} artworks, ${igdbReferenceCount(game.videos)} videos.`,
    "Rights note: cover, screenshot, artwork and video references are metadata signals, not permission to republish those assets.",
  ].filter((line): line is string => line !== undefined);
  return lines.join("\n");
}

function igdbSourceUrl(game: IgdbGame): string {
  if (game.url?.startsWith("https://")) return game.url;
  if (game.slug) return `https://www.igdb.com/games/${encodeURIComponent(game.slug)}`;
  return "https://www.igdb.com/games";
}

export class IgdbAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  private apiClient?: IgdbApiClient;

  constructor(runtime: AdapterRuntime = {}) {
    super(definition("igdb"), runtime);
  }

  private credentials(): { clientId: string; clientSecret: string } {
    const env = this.runtime.env ?? process.env;
    if (env.IGDB_COMMERCIAL_APPROVED !== "true") {
      throw new AdapterConfigurationError(this.definition.id, "IGDB production use requires IGDB_COMMERCIAL_APPROVED to be exactly true");
    }
    if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
      throw new AdapterConfigurationError(this.definition.id, "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are required");
    }
    return { clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET };
  }

  private api(): IgdbApiClient {
    if (!this.apiClient) {
      const credentials = this.credentials();
      this.apiClient = new IgdbApiClient({
        ...credentials,
        env: this.runtime.env,
        fetch: this.runtime.fetch,
        now: this.runtime.now,
        random: this.runtime.random,
        sleep: this.runtime.sleep,
        http: this.http,
      });
    }
    return this.apiClient;
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    requireQueryString(query.query, "query");
    const response = await this.api().games({
      search: query.query,
      fields: [
        "name",
        "slug",
        "summary",
        "storyline",
        "first_release_date",
        "url",
        "rating",
        "aggregated_rating",
        "total_rating",
        "rating_count",
        "cover.*",
        "screenshots.*",
        "artworks.*",
        "platforms.name",
        "genres.name",
        "franchises.name",
        "collections.name",
        "release_dates.human",
        "videos.name",
        "themes.name",
        "game_modes.name",
        "external_games.url",
        "websites.url",
        "involved_companies.company.name",
      ],
      limit: Math.min(50, query.limit ?? 10),
    });
    const cache = response.cache;
    const licence = customLicence({
      name: "IGDB production API use authorized by written correspondence dated 2026-11-30",
      url: "https://api-docs.igdb.com/",
      commercialUse: true,
      requiresAttribution: true,
    });
    const items = response.data.map((game) => {
      const sourceUrl = igdbSourceUrl(game);
      return this.item({
        id: `igdb-${game.id}`,
        sourceUrl,
        title: game.name,
        summary: game.summary ?? `IGDB metadata for ${game.name}.`,
        body: igdbGameBody(game),
        publishedAt: game.first_release_date ? new Date(game.first_release_date * 1000).toISOString() : undefined,
        author: "IGDB",
        licence,
        attribution: this.attribution("Game data provided by IGDB. View on IGDB.com. Production API use authorized by IGDB correspondence dated 2026-11-30.", sourceUrl, "IGDB", licence),
        reuseAllowed: true,
        cache,
        igdbGame: buildIgdbGameFacts(game),
        usageConstraints: [
          "production-integration-authorized-by-written-correspondence-2026-11-30",
          "commercial-partnership-not-finalized",
          "operator-confirmed-approval-required",
          "metadata-use-per-correspondence",
          "cover-and-screenshot-use-rights-conscious",
          "verify-asset-rights-before-display",
          "data-dumps-disabled-until-formal-partner-access",
        ],
      });
    });
    return this.result({ items, cache });
  }
}

const openverseResultSchema = z.object({
  id: z.string().min(1),
  title: z.string().optional().nullable(),
  creator: z.string().optional().nullable(),
  license: z.string().min(1),
  license_url: z.string().url().optional().nullable(),
  foreign_landing_url: z.string().url().optional().nullable(),
  url: z.string().url().optional().nullable(),
}).catchall(z.unknown());

const openverseResponseSchema = z.object({
  results: z.array(openverseResultSchema).default([]),
});

export class OpenverseAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("openverse"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const token = this.runtime.env?.OPENVERSE_ACCESS_TOKEN ?? process.env.OPENVERSE_ACCESS_TOKEN;
    if (!token) throw new AdapterConfigurationError(this.definition.id, "OPENVERSE_ACCESS_TOKEN is required for activation in this registry");
    const params = new URLSearchParams({ q: requireQueryString(query.query, "query"), page_size: String(query.limit ?? 10), license_type: "commercial" });
    const url = `https://api.openverse.org/v1/images/?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url, { headers: { authorization: `Bearer ${token}` } });
    const parsed = this.validate(openverseResponseSchema, data, "image-search");
    const cache = this.cacheFor({ operation: "image-search", query, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const asset of parsed.results) {
      if (!commercialLicenceAllowed(asset.license)) {
        skipped.push({ id: asset.id, reason: "licence-does-not-permit-commercial-use" });
        continue;
      }
      const sourceUrl = asset.foreign_landing_url ?? asset.url;
      if (!sourceUrl) {
        skipped.push({ id: asset.id, reason: "source-url-missing" });
        continue;
      }
      const licence = customLicence({
        name: asset.license.toUpperCase(),
        url: asset.license_url ?? undefined,
        commercialUse: true,
        requiresAttribution: true,
        shareAlike: asset.license.toLowerCase().includes("sa"),
      });
      items.push(this.item({
        id: `openverse-${asset.id}`,
        sourceUrl,
        title: asset.title ?? `Openverse asset ${asset.id}`,
        summary: `Openverse asset licensed ${asset.license}. Verify the licence at the source before publication.`,
        author: asset.creator ?? undefined,
        licence,
        attribution: this.attribution(`${asset.creator ?? "Creator"}, ${licence.name}, source link`, sourceUrl, asset.creator ?? undefined, licence),
        reuseAllowed: true,
        cache,
        usageConstraints: ["verify-per-asset-licence", "commercial-licence-filtered"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

const pexelsPhotoSchema = z.object({
  id: z.number(),
  photographer: z.string().min(1),
  photographer_url: z.string().url().optional(),
  url: z.string().url(),
  alt: z.string().optional().nullable(),
  src: z.object({ original: z.string().url().optional(), large: z.string().url().optional() }).catchall(z.unknown()).optional(),
}).catchall(z.unknown());

const pexelsResponseSchema = z.object({
  photos: z.array(pexelsPhotoSchema).default([]),
});

export class PexelsAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("pexels"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const key = this.runtime.env?.PEXELS_API_KEY ?? process.env.PEXELS_API_KEY;
    if (!key) throw new AdapterConfigurationError(this.definition.id, "PEXELS_API_KEY is required");
    const params = new URLSearchParams({ query: requireQueryString(query.query, "query"), per_page: String(query.limit ?? 10) });
    const url = `https://api.pexels.com/v1/search?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url, { headers: { authorization: key } });
    const parsed = this.validate(pexelsResponseSchema, data, "photo-search");
    const cache = this.cacheFor({ operation: "photo-search", query, rawBody: response.bodyText, context });
    const licence = customLicence({
      name: "Pexels licence",
      url: "https://www.pexels.com/license/",
      commercialUse: true,
      requiresAttribution: true,
    });
    const items = parsed.photos.map((photo) => this.item({
      id: `pexels-${photo.id}`,
      sourceUrl: photo.url,
      title: photo.alt ?? `Photo by ${photo.photographer}`,
      summary: `Photo by ${photo.photographer} on Pexels. Do not sell unaltered copies or imply endorsement.`,
      author: photo.photographer,
      licence,
      attribution: this.attribution(`${photo.photographer} on Pexels`, photo.url, photo.photographer, licence),
      reuseAllowed: true,
      cache,
      usageConstraints: ["verify-current-pexels-terms", "no-unaltered-copies-sold", "no-implied-endorsement"],
    }));
    return this.result({ items, cache });
  }
}
