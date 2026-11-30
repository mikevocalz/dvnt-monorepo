import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { extractCommonsLicence, licences, sanitizeHtmlToText } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const wikidataEntitySchema = z.object({
  id: z.string().min(1),
  label: z.string().optional(),
  description: z.string().optional(),
  url: z.string().optional(),
}).catchall(z.unknown());

const wikidataResponseSchema = z.object({
  search: z.array(wikidataEntitySchema).default([]),
});

export class WikidataAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("wikidata"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({
      action: "wbsearchentities",
      search: requireQueryString(query.query, "query"),
      language: "en",
      format: "json",
      limit: String(query.limit ?? 10),
    });
    const url = `https://www.wikidata.org/w/api.php?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(wikidataResponseSchema, data, "entity-search");
    const cache = this.cacheFor({ operation: "entity-search", query, rawBody: response.bodyText, context });
    const items = parsed.search.map((entity) => {
      const sourceUrl = entity.url ?? `https://www.wikidata.org/wiki/${entity.id}`;
      return this.item({
        id: `wikidata-${entity.id}`,
        sourceUrl,
        title: entity.label ?? entity.id,
        summary: entity.description ?? `Wikidata fact record ${entity.id}.`,
        author: "Wikidata contributors",
        licence: licences.cc0,
        attribution: this.attribution("Wikidata link where facts are shown", sourceUrl, "Wikidata contributors", licences.cc0),
        reuseAllowed: true,
        cache,
        usageConstraints: ["cc0-facts", "link-wikidata-record"],
      });
    });
    return this.result({ items, cache });
  }
}

const metadataValueSchema = z.object({ value: z.unknown().optional() }).catchall(z.unknown());

const commonsImageInfoSchema = z.object({
  url: z.string().url().optional(),
  descriptionurl: z.string().url().optional(),
  extmetadata: z.record(z.string(), metadataValueSchema).optional(),
}).catchall(z.unknown());

const commonsPageSchema = z.object({
  pageid: z.number().optional(),
  title: z.string().min(1),
  imageinfo: z.array(commonsImageInfoSchema).optional(),
}).catchall(z.unknown());

const commonsResponseSchema = z.object({
  query: z.object({
    pages: z.record(z.string(), commonsPageSchema),
  }).optional(),
}).catchall(z.unknown());

function metadataText(metadata: Record<string, z.infer<typeof metadataValueSchema>> | undefined, key: string): string | undefined {
  const value = metadata?.[key]?.value;
  return typeof value === "string" ? value : undefined;
}

export class WikimediaCommonsAdapter extends RegistryAdapter<{ query: string; limit?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("wikimedia-commons"), runtime);
  }

  async fetchItems(query: { query: string; limit?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const params = new URLSearchParams({
      action: "query",
      generator: "search",
      gsrsearch: requireQueryString(query.query, "query"),
      gsrnamespace: "6",
      gsrlimit: String(query.limit ?? 10),
      prop: "imageinfo",
      iiprop: "url|extmetadata",
      format: "json",
    });
    const url = `https://commons.wikimedia.org/w/api.php?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(commonsResponseSchema, data, "file-search");
    const cache = this.cacheFor({ operation: "file-search", query, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const page of Object.values(parsed.query?.pages ?? {})) {
      const info = page.imageinfo?.[0];
      const sourceUrl = info?.descriptionurl ?? info?.url;
      if (!sourceUrl) {
        skipped.push({ id: page.title, reason: "source-url-missing" });
        continue;
      }
      const metadata = info?.extmetadata;
      const description = sanitizeHtmlToText(metadataText(metadata, "ImageDescription") ?? page.title, 1500);
      const categories = sanitizeHtmlToText(metadataText(metadata, "Categories") ?? "", 1000).toLowerCase();
      const rights = extractCommonsLicence({
        LicenseShortName: metadataText(metadata, "LicenseShortName"),
        UsageTerms: metadataText(metadata, "UsageTerms"),
        Artist: metadataText(metadata, "Artist"),
        ImageDescription: metadataText(metadata, "ImageDescription"),
        LicenseUrl: metadataText(metadata, "LicenseUrl"),
      }, sourceUrl);
      if ((categories.includes("living people") || description.toLowerCase().includes("living people")) && !rights.licence?.publicDomain) {
        skipped.push({ id: page.title, reason: "identifiable-living-person-rights-not-clear" });
        continue;
      }
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: page.title, reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `commons-${page.pageid ?? page.title}`,
        sourceUrl,
        title: page.title.replace(/^File:/, ""),
        summary: description,
        author: rights.attribution.author,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: true,
        cache,
        usageConstraints: rights.licence.shareAlike ? ["sharealike-required", "per-file-licence"] : ["per-file-licence"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}
