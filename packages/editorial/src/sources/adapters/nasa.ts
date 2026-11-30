import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { customLicence, enforceNasaApod } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const nasaLicence = customLicence({
  name: "NASA media use guidelines, asset-specific",
  url: "https://www.nasa.gov/nasa-brand-center/images-and-media/",
  commercialUse: true,
  requiresAttribution: true,
});

const nasaImageDataSchema = z.object({
  title: z.string().min(1),
  description: z.string().optional(),
  date_created: z.string().optional(),
  nasa_id: z.string().optional(),
  center: z.string().optional(),
  photographer: z.string().optional(),
}).catchall(z.unknown());

const nasaImageItemSchema = z.object({
  href: z.string().url().optional(),
  data: z.array(nasaImageDataSchema).min(1),
  links: z.array(z.object({ href: z.string().url(), rel: z.string().optional() })).optional(),
}).catchall(z.unknown());

const nasaImageResponseSchema = z.object({
  collection: z.object({
    items: z.array(nasaImageItemSchema).default([]),
  }),
});

export class NasaImageLibraryAdapter extends RegistryAdapter<{ query: string; pageSize?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("nasa-images"), runtime);
  }

  async fetchItems(query: { query: string; pageSize?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({ q: requireQueryString(query.query, "query"), media_type: "image", page_size: String(query.pageSize ?? 10) });
    const url = `https://images-api.nasa.gov/search?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(nasaImageResponseSchema, data, "image-search");
    const cache = this.cacheFor({ operation: "image-search", query, rawBody: response.bodyText, context });
    const items = parsed.collection.items.map((entry, index) => {
      const asset = entry.data[0];
      if (!asset) throw new Error("validated NASA entry missing data");
      const sourceUrl = entry.links?.[0]?.href ?? entry.href ?? "https://images.nasa.gov/";
      const creator = asset.photographer ?? asset.center ?? "NASA";
      return this.item({
        id: `nasa-image-${asset.nasa_id ?? index}`,
        sourceUrl,
        title: asset.title,
        summary: asset.description ?? `${asset.title} from the NASA Image Library.`,
        publishedAt: asset.date_created,
        author: creator,
        licence: nasaLicence,
        attribution: this.attribution(`Credit: NASA${asset.photographer ? `/${asset.photographer}` : ""}`, sourceUrl, creator, nasaLicence),
        reuseAllowed: true,
        cache,
        usageConstraints: ["asset-specific-rights-review", "no-nasa-insignia", "no-implied-endorsement"],
      });
    });
    return this.result({ items, cache });
  }
}

const epicEntrySchema = z.object({
  identifier: z.string().min(1),
  caption: z.string().optional(),
  image: z.string().min(1),
  date: z.string().min(1),
}).catchall(z.unknown());

export class NasaEpicAdapter extends RegistryAdapter<{ date?: string } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("nasa-epic"), runtime);
  }

  async fetchItems(query?: { date?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const endpoint = query?.date ? `https://epic.gsfc.nasa.gov/api/natural/date/${query.date}` : "https://epic.gsfc.nasa.gov/api/natural";
    const { data, response } = await this.http.requestJson<unknown>(endpoint);
    const parsed = this.validate(z.array(epicEntrySchema), data, "epic-natural");
    const cache = this.cacheFor({ operation: "epic-natural", query: query ?? {}, rawBody: response.bodyText, context });
    const items = parsed.map((entry) => {
      const day = entry.date.slice(0, 10).replaceAll("-", "/");
      const sourceUrl = `https://epic.gsfc.nasa.gov/archive/natural/${day}/png/${entry.image}.png`;
      return this.item({
        id: `nasa-epic-${entry.identifier}`,
        sourceUrl,
        title: entry.caption || `NASA EPIC Earth image ${entry.identifier}`,
        summary: `Earth Polychromatic Imaging Camera image captured ${entry.date}.`,
        publishedAt: entry.date,
        author: "NASA EPIC Team",
        licence: nasaLicence,
        attribution: this.attribution("Credit: NASA EPIC Team", sourceUrl, "NASA EPIC Team", nasaLicence),
        reuseAllowed: true,
        cache,
        usageConstraints: ["no-implied-endorsement"],
      });
    });
    return this.result({ items, cache });
  }
}

const eonetEventSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional().nullable(),
  link: z.string().url(),
  categories: z.array(z.object({ title: z.string().optional() }).catchall(z.unknown())).default([]),
  geometry: z.array(z.object({ date: z.string().optional() }).catchall(z.unknown())).default([]),
}).catchall(z.unknown());

const eonetResponseSchema = z.object({
  events: z.array(eonetEventSchema).default([]),
});

export class NasaEonetAdapter extends RegistryAdapter<{ status?: "open" | "closed" | "all"; limit?: number } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("nasa-eonet"), runtime);
  }

  async fetchItems(query?: { status?: "open" | "closed" | "all"; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({ status: query?.status ?? "open", limit: String(query?.limit ?? 20) });
    const url = `https://eonet.gsfc.nasa.gov/api/v3/events?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(eonetResponseSchema, data, "eonet-events");
    const cache = this.cacheFor({ operation: "eonet-events", query: query ?? {}, rawBody: response.bodyText, context });
    const items = parsed.events.map((event) => this.item({
      id: `nasa-eonet-${event.id}`,
      sourceUrl: event.link,
      title: event.title,
      summary: event.description ?? `NASA EONET event categorized as ${event.categories.map((entry) => entry.title).filter(Boolean).join(", ") || "uncategorized"}.`,
      publishedAt: event.geometry[0]?.date,
      author: "NASA EONET",
      licence: nasaLicence,
      attribution: this.attribution("Credit: NASA EONET", event.link, "NASA EONET", nasaLicence),
      reuseAllowed: true,
      cache,
      usageConstraints: ["event-data-lead", "verify-current-event-status"],
    }));
    return this.result({ items, cache });
  }
}

const apodSchema = z.object({
  date: z.string().optional(),
  title: z.string().min(1),
  explanation: z.string().min(1),
  url: z.string().url(),
  hdurl: z.string().url().optional(),
  media_type: z.string().optional(),
  copyright: z.string().optional(),
  service_version: z.string().optional(),
}).catchall(z.unknown());

export class NasaApodAdapter extends RegistryAdapter<{ date?: string } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("nasa-apod"), runtime);
  }

  async fetchItems(query?: { date?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const key = this.runtime.env?.NASA_API_KEY ?? process.env.NASA_API_KEY;
    if (!key) throw new Error("NASA_API_KEY is required");
    const params = new URLSearchParams({ api_key: key });
    if (query?.date) params.set("date", query.date);
    const url = `https://api.nasa.gov/planetary/apod?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(apodSchema, data, "apod");
    const cache = this.cacheFor({ operation: "apod", query: query ?? {}, rawBody: response.bodyText, context });
    const rights = enforceNasaApod({ copyright: parsed.copyright, mediaType: parsed.media_type, title: parsed.title, sourceUrl: parsed.url });
    if (!rights.allowed || !rights.licence || !rights.attribution) {
      return this.result({ items: [], cache, skipped: [{ id: `nasa-apod-${parsed.date ?? "latest"}`, reason: rights.reasons.join(";") }] });
    }
    const item = this.item({
      id: `nasa-apod-${parsed.date ?? "latest"}`,
      sourceUrl: parsed.hdurl ?? parsed.url,
      title: parsed.title,
      summary: parsed.explanation,
      publishedAt: parsed.date,
      author: parsed.copyright ?? "NASA",
      licence: rights.licence,
      attribution: rights.attribution,
      reuseAllowed: true,
      cache,
      usageConstraints: ["asset-specific-rights", "no-nasa-insignia", "no-implied-endorsement"],
    });
    return this.result({ items: [item], cache });
  }
}
