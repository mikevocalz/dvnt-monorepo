import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { commercialLicenceAllowed, customLicence } from "../rights.ts";
import { AdapterConfigurationError, type AdapterFetchContext, type AdapterResult, type AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const twitchTokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().optional(),
});

const igdbGameSchema = z.object({
  id: z.number(),
  name: z.string().min(1),
  summary: z.string().optional(),
  first_release_date: z.number().optional(),
  url: z.string().url().optional(),
}).catchall(z.unknown());

export class IgdbAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("igdb"), runtime);
  }

  private credentials(): { clientId: string; clientSecret: string } {
    const env = this.runtime.env ?? process.env;
    if (env.IGDB_COMMERCIAL_APPROVED !== "true") {
      throw new AdapterConfigurationError(this.definition.id, "IGDB is disabled until IGDB_COMMERCIAL_APPROVED is exactly true");
    }
    if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
      throw new AdapterConfigurationError(this.definition.id, "TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are required");
    }
    return { clientId: env.TWITCH_CLIENT_ID, clientSecret: env.TWITCH_CLIENT_SECRET };
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const { clientId, clientSecret } = this.credentials();
    const tokenParams = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
    });
    const tokenResponse = await this.http.requestJson<unknown>("https://id.twitch.tv/oauth2/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: tokenParams.toString(),
    });
    const token = this.validate(twitchTokenSchema, tokenResponse.data, "twitch-token");
    const safeSearch = requireQueryString(query.query, "query").replace(/["\\;\r\n]+/g, " ").slice(0, 100);
    const body = `search "${safeSearch}"; fields name,summary,first_release_date,url; limit ${Math.min(50, query.limit ?? 10)};`;
    const gamesResponse = await this.http.requestJson<unknown>("https://api.igdb.com/v4/games", {
      method: "POST",
      headers: {
        "client-id": clientId,
        authorization: `Bearer ${token.access_token}`,
        "content-type": "text/plain",
      },
      body,
    });
    const games = this.validate(z.array(igdbGameSchema), gamesResponse.data, "games");
    const rawBody = JSON.stringify({ tokenOmitted: true, games: gamesResponse.data });
    const cache = this.cacheFor({ operation: "game-search", query, rawBody, context });
    const licence = customLicence({
      name: "IGDB metadata use after written commercial approval",
      url: "https://api-docs.igdb.com/",
      commercialUse: true,
      requiresAttribution: true,
    });
    const items = games.map((game) => {
      const sourceUrl = game.url ?? `https://www.igdb.com/games/${game.id}`;
      return this.item({
        id: `igdb-${game.id}`,
        sourceUrl,
        title: game.name,
        summary: game.summary ?? `IGDB metadata for ${game.name}.`,
        publishedAt: game.first_release_date ? new Date(game.first_release_date * 1000).toISOString() : undefined,
        author: "IGDB",
        licence,
        attribution: this.attribution("IGDB.com credit after commercial approval", sourceUrl, "IGDB", licence),
        reuseAllowed: true,
        cache,
        usageConstraints: ["metadata-only", "cover-art-and-screenshots-excluded-unless-rights-confirmed"],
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
