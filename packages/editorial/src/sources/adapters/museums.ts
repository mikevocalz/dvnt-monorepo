import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { enforceMuseumRights, sanitizeHtmlToText } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const aicArtworkSchema = z.object({
  id: z.number(),
  title: z.string().min(1),
  artist_display: z.string().optional().nullable(),
  is_public_domain: z.boolean().optional(),
  description: z.string().optional().nullable(),
  date_display: z.string().optional().nullable(),
}).catchall(z.unknown());

const aicResponseSchema = z.object({
  data: z.array(aicArtworkSchema).default([]),
});

export class ArtInstituteChicagoAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("art-institute-chicago"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({
      q: requireQueryString(query.query, "query"),
      limit: String(query.limit ?? 10),
      fields: "id,title,artist_display,is_public_domain,description,date_display",
    });
    const url = `https://api.artic.edu/api/v1/artworks/search?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url, {
      headers: { "AIC-User-Agent": this.http.userAgent },
    });
    const parsed = this.validate(aicResponseSchema, data, "artwork-search");
    const cache = this.cacheFor({ operation: "artwork-search", query, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const artwork of parsed.data) {
      const sourceUrl = `https://www.artic.edu/artworks/${artwork.id}`;
      const attributionText = `${artwork.artist_display ?? "Unknown artist"}, ${artwork.title}, Art Institute of Chicago, CC0/public domain, source link`;
      const rights = enforceMuseumRights({
        museum: "Art Institute of Chicago",
        isPublicDomain: artwork.is_public_domain,
        licenceName: artwork.is_public_domain ? "CC0" : undefined,
        sourceUrl,
        attributionText,
      });
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: String(artwork.id), reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `aic-${artwork.id}`,
        sourceUrl,
        title: artwork.title,
        summary: sanitizeHtmlToText(artwork.description ?? `${artwork.title} at the Art Institute of Chicago.`, 1500),
        publishedAt: artwork.date_display ?? undefined,
        author: artwork.artist_display ?? undefined,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: true,
        cache,
        usageConstraints: ["public-domain-only", "description-cc-by-4.0"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

const metObjectSchema = z.object({
  objectID: z.number(),
  title: z.string().min(1),
  artistDisplayName: z.string().optional(),
  objectDate: z.string().optional(),
  isPublicDomain: z.boolean(),
  objectURL: z.string().url().optional(),
  primaryImage: z.string().optional(),
  creditLine: z.string().optional(),
}).catchall(z.unknown());

export class MetMuseumAdapter extends RegistryAdapter<{ objectIds: number[] }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("met"), runtime);
  }

  async searchObjectIds(query: string): Promise<number[]> {
    const params = new URLSearchParams({ q: requireQueryString(query, "query") });
    const url = `https://collectionapi.metmuseum.org/public/collection/v1.1/search?${params.toString()}`;
    const { data } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(z.object({ objectIDs: z.array(z.number()).nullable().default([]) }), data, "object-search");
    return parsed.objectIDs ?? [];
  }

  async fetchItems(query: { objectIds: number[] }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const rawBodies: string[] = [];
    const objects = [];
    for (const objectId of query.objectIds.slice(0, 20)) {
      const url = `https://collectionapi.metmuseum.org/public/collection/v1/objects/${objectId}`;
      const { data, response } = await this.http.requestJson<unknown>(url);
      rawBodies.push(response.bodyText);
      objects.push(this.validate(metObjectSchema, data, `object-${objectId}`));
    }
    const cache = this.cacheFor({ operation: "objects", query, rawBody: rawBodies.join("\n"), context });
    const items = [];
    const skipped = [];
    for (const object of objects) {
      const sourceUrl = object.objectURL ?? `https://www.metmuseum.org/art/collection/search/${object.objectID}`;
      const artist = object.artistDisplayName || "Unknown artist";
      const rights = enforceMuseumRights({
        museum: "The Metropolitan Museum of Art",
        isPublicDomain: object.isPublicDomain,
        licenceName: object.isPublicDomain ? "CC0" : undefined,
        sourceUrl,
        attributionText: `${artist}, ${object.title}, The Metropolitan Museum of Art, CC0, source link`,
      });
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: String(object.objectID), reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `met-${object.objectID}`,
        sourceUrl,
        title: object.title,
        summary: object.creditLine ?? `${object.title} at The Metropolitan Museum of Art.`,
        publishedAt: object.objectDate,
        author: artist,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: true,
        cache,
        usageConstraints: ["public-domain-only"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

const clevelandArtworkSchema = z.object({
  id: z.number(),
  title: z.string().min(1),
  creators: z.array(z.object({ description: z.string().optional() }).catchall(z.unknown())).optional(),
  share_license_status: z.string().optional(),
  url: z.string().url().optional(),
  creation_date: z.string().optional(),
  description: z.string().optional().nullable(),
}).catchall(z.unknown());

const clevelandResponseSchema = z.object({
  data: z.array(clevelandArtworkSchema).default([]),
});

export class ClevelandMuseumAdapter extends RegistryAdapter<{ query?: string; limit?: number } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("cleveland"), runtime);
  }

  async fetchItems(query?: { query?: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({ limit: String(query?.limit ?? 10), cc0: "1" });
    if (query?.query) params.set("q", query.query);
    const url = `https://openaccess-api.clevelandart.org/api/artworks/?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(clevelandResponseSchema, data, "artwork-search");
    const cache = this.cacheFor({ operation: "artwork-search", query: query ?? {}, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const artwork of parsed.data) {
      const sourceUrl = artwork.url ?? `https://www.clevelandart.org/art/${artwork.id}`;
      const artist = artwork.creators?.map((creator) => creator.description).filter(Boolean).join("; ") || "Unknown artist";
      const rights = enforceMuseumRights({
        museum: "Cleveland Museum of Art",
        licenceName: artwork.share_license_status,
        sourceUrl,
        attributionText: `${artist}, ${artwork.title}, Cleveland Museum of Art, CC0, source link`,
      });
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: String(artwork.id), reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `cleveland-${artwork.id}`,
        sourceUrl,
        title: artwork.title,
        summary: sanitizeHtmlToText(artwork.description ?? `${artwork.title} at Cleveland Museum of Art.`, 1500),
        publishedAt: artwork.creation_date,
        author: artist,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: true,
        cache,
        usageConstraints: ["cc0-only"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

const rijksSearchSchema = z.object({
  orderedItems: z.array(z.object({ id: z.string().url() }).catchall(z.unknown())).default([]),
}).catchall(z.unknown());

function findStrings(value: unknown, keyFragments: string[]): string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => findStrings(entry, keyFragments));
  if (typeof value !== "object" || value === null) return [];
  const output: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const lower = key.toLowerCase();
    if (typeof child === "string" && keyFragments.some((fragment) => lower.includes(fragment))) output.push(child);
    output.push(...findStrings(child, keyFragments));
  }
  return output;
}

export class RijksmuseumAdapter extends RegistryAdapter<{ query?: string; maxObjects?: number } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("rijksmuseum"), runtime);
  }

  async fetchItems(query?: { query?: string; maxObjects?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams();
    if (query?.query) params.set("description", query.query);
    const searchUrl = `https://data.rijksmuseum.nl/search/collection${params.size > 0 ? `?${params.toString()}` : ""}`;
    const search = await this.http.requestJson<unknown>(searchUrl, { headers: { accept: "application/ld+json, application/json" } });
    const parsedSearch = this.validate(rijksSearchSchema, search.data, "collection-search");
    const objectUrls = parsedSearch.orderedItems.map((entry) => entry.id).slice(0, query?.maxObjects ?? 5);
    const rawBodies = [search.response.bodyText];
    const records: unknown[] = [];
    for (const objectUrl of objectUrls) {
      const objectResponse = await this.http.requestJson<unknown>(objectUrl, { headers: { accept: "application/ld+json, application/json" } });
      rawBodies.push(objectResponse.response.bodyText);
      records.push(objectResponse.data);
    }
    const cache = this.cacheFor({ operation: "collection-search", query: query ?? {}, rawBody: rawBodies.join("\n"), context });
    const items = [];
    const skipped = [];
    for (const [index, record] of records.entries()) {
      const objectUrl = objectUrls[index] ?? searchUrl;
      const titles = findStrings(record, ["label", "title"]);
      const creators = findStrings(record, ["creator", "actor"]);
      const rightsStrings = findStrings(record, ["rights", "license", "licence"]);
      const title = titles[0] ?? `Rijksmuseum object ${index + 1}`;
      const creator = creators[0] ?? "Unknown artist";
      const licenceName = rightsStrings.find((entry) => entry.toLowerCase().includes("cc0") || entry.toLowerCase().includes("public domain"));
      const rights = enforceMuseumRights({
        museum: "Rijksmuseum",
        licenceName,
        sourceUrl: objectUrl,
        attributionText: `${creator}, ${title}, Rijksmuseum, verified object rights, source link`,
      });
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: objectUrl, reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `rijksmuseum-${objectUrl}`,
        sourceUrl: objectUrl,
        title,
        summary: `${title} from the Rijksmuseum collection. Per-object rights were present in the linked data record.`,
        author: creator,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: true,
        cache,
        usageConstraints: ["verify-per-object-rights", "credit-requested"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}
