import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { customLicence, enforceLocRights, licences } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const congressBillSchema = z.object({
  congress: z.number().optional(),
  number: z.string().optional(),
  type: z.string().optional(),
  title: z.string().min(1),
  introducedDate: z.string().optional(),
  url: z.string().url().optional(),
  latestAction: z.object({
    actionDate: z.string().optional(),
    text: z.string().optional(),
  }).optional(),
});

const congressResponseSchema = z.object({
  bills: z.array(congressBillSchema).default([]),
});

export class CongressGovAdapter extends RegistryAdapter<{ limit?: number; offset?: number } | undefined> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("congress-gov"), runtime);
  }

  async fetchItems(query?: { limit?: number; offset?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({ format: "json", limit: String(query?.limit ?? 20), offset: String(query?.offset ?? 0) });
    const key = this.runtime.env?.CONGRESS_API_KEY ?? process.env.CONGRESS_API_KEY;
    if (key) params.set("api_key", key);
    const url = `https://api.congress.gov/v3/bill?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(congressResponseSchema, data, "bill-list");
    const cache = this.cacheFor({ operation: "bill-list", query: query ?? {}, rawBody: response.bodyText, context });
    const items = parsed.bills.map((bill) => {
      const label = `${bill.type ?? "bill"} ${bill.number ?? "unknown"}`.trim();
      const sourceUrl = bill.url ?? "https://www.congress.gov/";
      return this.item({
        id: `congress-${bill.congress ?? "current"}-${bill.type ?? "bill"}-${bill.number ?? bill.title.slice(0, 30)}`,
        sourceUrl,
        title: bill.title,
        summary: bill.latestAction?.text ?? `Congress.gov primary source record for ${label}.`,
        publishedAt: bill.latestAction?.actionDate ?? bill.introducedDate,
        author: "Congress.gov",
        licence: licences.government,
        attribution: this.attribution("Congress.gov source and document link", sourceUrl, "Congress.gov", licences.government),
        reuseAllowed: true,
        cache,
        usageConstraints: ["link-primary-document"],
      });
    });
    return this.result({ items, cache });
  }
}

const locResultSchema = z.object({
  id: z.union([z.string(), z.number()]).optional(),
  title: z.union([z.string(), z.array(z.string())]).optional(),
  url: z.string().url().optional(),
  item: z.object({
    rights: z.unknown().optional(),
    created_published: z.unknown().optional(),
    contributor: z.unknown().optional(),
  }).optional(),
  rights: z.unknown().optional(),
  date: z.string().optional(),
  contributor: z.unknown().optional(),
}).catchall(z.unknown());

const locResponseSchema = z.object({
  results: z.array(locResultSchema).default([]),
});

function locText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.filter((entry): entry is string => typeof entry === "string").join("; ");
  return "";
}

export class LibraryOfCongressAdapter extends RegistryAdapter<{ query: string; count?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("library-of-congress"), runtime);
  }

  async fetchItems(query: { query: string; count?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const search = requireQueryString(query.query, "query");
    const params = new URLSearchParams({ fo: "json", q: search, c: String(query.count ?? 10) });
    const url = `https://www.loc.gov/search/?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(locResponseSchema, data, "search");
    const cache = this.cacheFor({ operation: "search", query, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const result of parsed.results) {
      const title = locText(result.title) || "Library of Congress item";
      const sourceUrl = result.url ?? (result.id ? `https://www.loc.gov/item/${result.id}/` : "https://www.loc.gov/");
      const rightsStatement = locText(result.item?.rights ?? result.rights);
      const rights = enforceLocRights(rightsStatement);
      if (!rights.allowed) {
        skipped.push({ id: String(result.id ?? title), reason: rights.reasons.join(";") });
        continue;
      }
      const licence = customLicence({
        name: rightsStatement,
        commercialUse: true,
        requiresAttribution: true,
      });
      items.push(this.item({
        id: `loc-${String(result.id ?? sourceUrl)}`,
        sourceUrl,
        title,
        summary: rightsStatement,
        publishedAt: result.date,
        author: locText(result.item?.contributor ?? result.contributor) || undefined,
        licence,
        attribution: this.attribution(`${rightsStatement}; Library of Congress source link`, sourceUrl, locText(result.contributor) || undefined, licence),
        reuseAllowed: true,
        cache,
        usageConstraints: ["per-item-rights-statement-required"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

const wikipediaPageSchema = z.object({
  title: z.string().optional(),
  content_urls: z.object({
    desktop: z.object({ page: z.string().url().optional() }).optional(),
  }).optional(),
}).catchall(z.unknown());

const wikipediaEventSchema = z.object({
  text: z.string().min(1),
  year: z.number().optional(),
  pages: z.array(wikipediaPageSchema).default([]),
}).catchall(z.unknown());

const wikipediaFeedSchema = z.object({
  events: z.array(wikipediaEventSchema).default([]),
  births: z.array(wikipediaEventSchema).default([]),
  deaths: z.array(wikipediaEventSchema).default([]),
  holidays: z.array(wikipediaEventSchema).default([]),
}).catchall(z.unknown());

export class WikipediaOnThisDayAdapter extends RegistryAdapter<{ month: number; day: number; kind?: "events" | "births" | "deaths" | "holidays" | "all" }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("wikipedia-on-this-day"), runtime);
  }

  async fetchItems(query: { month: number; day: number; kind?: "events" | "births" | "deaths" | "holidays" | "all" }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    if (!Number.isInteger(query.month) || query.month < 1 || query.month > 12 || !Number.isInteger(query.day) || query.day < 1 || query.day > 31) {
      throw new RangeError("month and day must be valid calendar values");
    }
    const kind = query.kind ?? "events";
    const mm = String(query.month).padStart(2, "0");
    const dd = String(query.day).padStart(2, "0");
    const url = `https://en.wikipedia.org/api/rest_v1/feed/onthisday/${kind}/${mm}/${dd}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(wikipediaFeedSchema, data, "on-this-day");
    const cache = this.cacheFor({ operation: `on-this-day-${kind}`, query, rawBody: response.bodyText, context });
    const groups = kind === "all"
      ? [parsed.events, parsed.births, parsed.deaths, parsed.holidays].flat()
      : parsed[kind];
    const items = groups.map((event, index) => {
      const page = event.pages[0];
      const sourceUrl = page?.content_urls?.desktop?.page ?? `https://en.wikipedia.org/wiki/${encodeURIComponent(page?.title ?? "Main_Page")}`;
      return this.item({
        id: `wikipedia-on-this-day-${mm}-${dd}-${event.year ?? "unknown"}-${index}`,
        sourceUrl,
        title: `On this day${event.year ? ` in ${event.year}` : ""}`,
        summary: event.text,
        publishedAt: event.year ? String(event.year) : undefined,
        author: "Wikipedia contributors",
        licence: licences.ccBySa4,
        attribution: this.attribution("Wikipedia/Wikimedia credit and link; original editorial text required", sourceUrl, "Wikipedia contributors", licences.ccBySa4),
        reuseAllowed: true,
        cache,
        usageConstraints: ["lead-source-only", "write-original-text", "cc-by-sa-sharealike", "verify-independently"],
      });
    });
    return this.result({ items, cache });
  }
}
