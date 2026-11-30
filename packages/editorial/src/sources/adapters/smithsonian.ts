import { z } from "zod";
import { sourceRegistryById } from "../registry.ts";
import { enforceSmithsonianCc0, licences } from "../rights.ts";
import type { AdapterFetchContext, AdapterResult, AdapterRuntime } from "../types.ts";
import { RegistryAdapter, requireQueryString } from "./base.ts";

function definition(id: string) {
  const found = sourceRegistryById.get(id);
  if (!found) throw new Error(`Missing registry definition ${id}`);
  return found;
}

const smithsonianRowSchema = z.object({
  id: z.string().optional(),
  title: z.string().optional(),
  content: z.unknown().optional(),
  url: z.string().optional(),
}).catchall(z.unknown());

const smithsonianResponseSchema = z.object({
  response: z.object({
    rows: z.array(smithsonianRowSchema).default([]),
  }).optional(),
}).catchall(z.unknown());

function collectStrings(value: unknown, predicate: (key: string, value: string) => boolean, keyPath: string[] = []): string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => collectStrings(entry, predicate, keyPath));
  if (typeof value !== "object" || value === null) return [];
  const output: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (typeof child === "string" && predicate(key, child)) output.push(child);
    output.push(...collectStrings(child, predicate, [...keyPath, key]));
  }
  return output;
}

function usageAccessValues(content: unknown): string[] {
  const direct: string[] = [];
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (typeof value !== "object" || value === null) return;
    const record = value as Record<string, unknown>;
    const usage = record.usage;
    if (typeof usage === "object" && usage !== null && !Array.isArray(usage)) {
      const access = (usage as Record<string, unknown>).access;
      if (typeof access === "string") direct.push(access);
    }
    if (typeof record.access === "string" && "usage" in record) direct.push(record.access);
    Object.values(record).forEach(visit);
  };
  visit(content);
  return [...new Set(direct)];
}

export class SmithsonianAdapter extends RegistryAdapter<{ query: string; rows?: number }> {
  constructor(runtime: AdapterRuntime = {}) {
    super(definition("smithsonian"), runtime);
  }

  async fetchItems(query: { query: string; rows?: number }, context?: AdapterFetchContext): Promise<AdapterResult> {
    this.assertConfigured();
    const key = this.runtime.env?.SI_API_KEY ?? process.env.SI_API_KEY;
    if (!key) throw new Error("SI_API_KEY is required");
    const params = new URLSearchParams({ api_key: key, q: requireQueryString(query.query, "query"), rows: String(query.rows ?? 10) });
    const url = `https://api.si.edu/openaccess/api/v1.0/search?${params.toString()}`;
    const { data, response } = await this.http.requestJson<unknown>(url);
    const parsed = this.validate(smithsonianResponseSchema, data, "open-access-search");
    const cache = this.cacheFor({ operation: "open-access-search", query, rawBody: response.bodyText, context });
    const items = [];
    const skipped = [];
    for (const [index, row] of (parsed.response?.rows ?? []).entries()) {
      const title = row.title ?? collectStrings(row.content, (key) => key === "content")[0] ?? `Smithsonian record ${row.id ?? index}`;
      const sourceUrl = row.url ?? `https://www.si.edu/object/${encodeURIComponent(row.id ?? String(index))}`;
      const accessValues = usageAccessValues(row.content);
      const acceptedAccess = accessValues.find((value) => value.trim().toUpperCase() === "CC0");
      const rights = enforceSmithsonianCc0(acceptedAccess);
      if (!rights.allowed) {
        skipped.push({ id: row.id ?? String(index), reason: rights.reasons.join(";") });
        continue;
      }
      items.push(this.item({
        id: `smithsonian-${row.id ?? index}`,
        sourceUrl,
        title,
        summary: `Smithsonian Open Access record with CC0 media usage metadata.`,
        author: "Smithsonian Institution",
        licence: licences.cc0,
        attribution: this.attribution("Smithsonian credit; CC0 rights metadata retained", sourceUrl, "Smithsonian Institution", licences.cc0),
        reuseAllowed: true,
        cache,
        usageConstraints: ["cc0-media-only", "rights-metadata-mandatory"],
      }));
    }
    return this.result({ items, cache, skipped });
  }
}
