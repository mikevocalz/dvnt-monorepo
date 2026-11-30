import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { enforceRssRights, licences, sanitizeHtmlToText, sanitizeUntrustedText } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const normalizedFeedItemSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  link: z.string().url(),
  summary: z.string().max(5000),
  publishedAt: z.string().optional(),
  author: z.string().optional(),
});

export type NormalizedFeedItem = z.infer<typeof normalizedFeedItemSchema>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function arrayify(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function textValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (isRecord(value)) {
    const direct = value["#text"] ?? value._text ?? value.text;
    if (typeof direct === "string" || typeof direct === "number") return String(direct);
  }
  return "";
}

function firstString(record: Record<string, unknown>, names: string[]): string {
  for (const name of names) {
    const value = textValue(record[name]);
    if (value) return value;
  }
  return "";
}

function linkValue(value: unknown): string {
  if (typeof value === "string") return value;
  for (const entry of arrayify(value)) {
    if (isRecord(entry)) {
      const href = entry["@_href"] ?? entry.href;
      const rel = entry["@_rel"] ?? entry.rel;
      if (typeof href === "string" && (rel === undefined || rel === "alternate")) return href;
    }
  }
  return "";
}

export function parseFeed(xml: string, publisher: string): NormalizedFeedItem[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: "@_",
    textNodeName: "#text",
    parseTagValue: false,
    trimValues: true,
  });
  const document = parser.parse(xml) as unknown;
  if (!isRecord(document)) return [];
  const items: NormalizedFeedItem[] = [];
  const channel = isRecord(document.rss) ? document.rss.channel : undefined;
  for (const entry of arrayify(isRecord(channel) ? channel.item : undefined)) {
    if (!isRecord(entry)) continue;
    const link = firstString(entry, ["link", "guid"]);
    const title = firstString(entry, ["title"]);
    const rawSummary = firstString(entry, ["description", "summary", "content:encoded", "content"]);
    const id = firstString(entry, ["guid", "id"]) || link;
    const parsed = normalizedFeedItemSchema.safeParse({
      id,
      title: sanitizeUntrustedText(title, 500),
      link,
      summary: sanitizeHtmlToText(rawSummary, 1200),
      publishedAt: firstString(entry, ["pubDate", "published", "updated", "dc:date"]) || undefined,
      author: firstString(entry, ["author", "dc:creator", "creator"]) || publisher,
    });
    if (parsed.success) items.push(parsed.data);
  }
  const feed = isRecord(document.feed) ? document.feed : undefined;
  for (const entry of arrayify(isRecord(feed) ? feed.entry : undefined)) {
    if (!isRecord(entry)) continue;
    const link = linkValue(entry.link);
    const title = firstString(entry, ["title"]);
    const rawSummary = firstString(entry, ["summary", "content"]);
    const id = firstString(entry, ["id"]) || link;
    const parsed = normalizedFeedItemSchema.safeParse({
      id,
      title: sanitizeUntrustedText(title, 500),
      link,
      summary: sanitizeHtmlToText(rawSummary, 1200),
      publishedAt: firstString(entry, ["published", "updated"]) || undefined,
      author: firstString(entry, ["author", "dc:creator", "creator"]) || publisher,
    });
    if (parsed.success) items.push(parsed.data);
  }
  return items;
}

export interface PublisherFeed {
  publisher: string;
  feedUrl: string;
  account: "Wire" | "Culture" | "Multiverse";
}

export const publisherFeeds: readonly PublisherFeed[] = [
  { publisher: "The Root", feedUrl: "https://www.theroot.com/rss", account: "Wire" },
  { publisher: "Out", feedUrl: "https://www.out.com/feeds/feed.rss", account: "Culture" },
  { publisher: "Them", feedUrl: "https://www.them.us/feeds/feed.rss", account: "Culture" },
  { publisher: "GLAAD", feedUrl: "https://glaad.org/feed/", account: "Culture" },
  { publisher: "LGBTQ Nation", feedUrl: "https://www.lgbtqnation.com/feed/", account: "Culture" },
  { publisher: "The Advocate", feedUrl: "https://www.advocate.com/feeds/feed.rss", account: "Culture" },
  { publisher: "Gay City News", feedUrl: "https://gaycitynews.com/feed/", account: "Wire" },
] as const;

export class PublisherRssAdapter extends RegistryAdapter<{ feedUrl?: string; publisher?: string } | undefined> {
  private readonly defaultFeed: PublisherFeed;

  constructor(runtime: AdapterRuntime = {}, feed: PublisherFeed = publisherFeeds[0], registryId = "publisher-rss") {
    super(definition(registryId), runtime);
    this.defaultFeed = feed;
  }

  async fetchItems(query?: { feedUrl?: string; publisher?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const feedUrl = query?.feedUrl ?? this.defaultFeed.feedUrl;
    const publisher = query?.publisher ?? this.defaultFeed.publisher;
    const response = await this.http.request(feedUrl, { headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
    const feedItems = parseFeed(response.bodyText, publisher);
    const cache = this.cacheFor({ operation: "feed", query: { feedUrl }, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const feedItem of feedItems) {
      const rights = enforceRssRights({ publisher, link: feedItem.link, summary: feedItem.summary });
      if (!rights.allowed || !rights.licence || !rights.attribution) {
        skipped.push({ id: feedItem.id, reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `${this.definition.id}-${feedItem.id}`,
        sourceUrl: feedItem.link,
        title: feedItem.title,
        summary: feedItem.summary,
        publishedAt: feedItem.publishedAt,
        author: feedItem.author,
        licence: rights.licence,
        attribution: rights.attribution,
        reuseAllowed: false,
        cache,
        usageConstraints: ["headline-link-summary-only", "write-original-summary-before-publication", "no-article-body-republication"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}

export class NycCouncilRssAdapter extends PublisherRssAdapter {
  constructor(runtime: AdapterRuntime = {}) {
    super(runtime, { publisher: "NYC Council", feedUrl: "https://council.nyc.gov/press/feed/", account: "Wire" }, "nyc-council-rss");
  }
}

export class NoaaRssAdapter extends PublisherRssAdapter {
  constructor(runtime: AdapterRuntime = {}) {
    super(runtime, { publisher: "NOAA", feedUrl: "https://www.noaa.gov/rss.xml", account: "Wire" }, "noaa-rss");
  }
}

const gdeltArticleSchema = z.object({
  url: z.string().url(),
  title: z.string().min(1),
  seendate: z.string().optional(),
  domain: z.string().optional(),
  language: z.string().optional(),
  sourcecountry: z.string().optional(),
  socialimage: z.string().optional(),
});

const gdeltResponseSchema = z.object({
  articles: z.array(gdeltArticleSchema).default([]),
});

export class GdeltAdapter extends RegistryAdapter<{ query: string; maxRecords?: number; timespan?: string }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("gdelt"), runtime);
  }

  async fetchItems(query: { query: string; maxRecords?: number; timespan?: string }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const search = requireQueryString(query.query, "query");
    const params = new URLSearchParams({
      query: search,
      mode: "ArtList",
      format: "json",
      maxrecords: String(Math.min(250, Math.max(1, query.maxRecords ?? 50))),
    });
    if (query.timespan) params.set("timespan", query.timespan);
    const url = `https://api.gdeltproject.org/api/v2/doc/doc?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(gdeltResponseSchema, data, "article-search");
    const cache = this.cacheFor({ operation: "article-search", query, rawBody: response.bodyText, context });
    const items = parsed.articles.map((article) => this.item({
      id: `gdelt-${article.url}`,
      sourceUrl: article.url,
      title: article.title,
      summary: `GDELT discovery lead from ${article.domain ?? "unknown domain"}. Verify with primary or publisher sources before use.`,
      publishedAt: article.seendate,
      author: article.domain,
      licence: licences.discoveryOnly,
      attribution: this.attribution("Cite GDELT and link gdeltproject.org", "https://www.gdeltproject.org/", article.domain, licences.discoveryOnly),
      reuseAllowed: false,
      cache,
      usageConstraints: ["discovery-only", "never-sole-verification", "verify-independently-before-publication"],
    }));
    return this.result({ items, cache });
  }
}
