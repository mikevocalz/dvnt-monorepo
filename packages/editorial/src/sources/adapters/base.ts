import { createCacheMetadata } from "../cache.ts";
import { HttpClient, identifyingUserAgent } from "../http.ts";
import { resolveAuthState } from "../registry.ts";
import { makeAttribution, sanitizeUntrustedText } from "../rights.ts";
import {
  AdapterConfigurationError,
  AdapterValidationError,
  adapterResultSchema,
  sanitizedItemSchema,
  type AdapterFetchContext,
  type AdapterResult,
  type AdapterRuntime,
  type Attribution,
  type CacheMetadata,
  type HealthState,
  type Licence,
  type SanitizedItem,
  type SourceAdapter,
  type SourceDefinition,
} from "../types.ts";
import type { z } from "zod";
import type { IgdbGameFacts } from "../../schemas.ts";

export abstract class RegistryAdapter<TQuery> implements SourceAdapter<TQuery> {
  readonly definition: SourceDefinition;
  protected readonly http: HttpClient;
  protected readonly runtime: AdapterRuntime;

  protected constructor(definition: SourceDefinition, runtime: AdapterRuntime = {}, userAgent?: string) {
    this.definition = definition;
    this.runtime = runtime;
    this.http = new HttpClient({
      fetch: runtime.fetch,
      now: runtime.now,
      random: runtime.random,
      sleep: runtime.sleep,
      userAgent: userAgent ?? identifyingUserAgent("DVNT-Editorial", runtime.env?.DVNT_EDITORIAL_CONTACT),
      rateLimit: definition.rateLimit,
      timeoutMs: 15_000,
      maxBytes: 3_000_000,
      maxRedirects: 3,
    });
  }

  authState(env: Record<string, string | undefined> = this.runtime.env ?? process.env) {
    return resolveAuthState(this.definition, env);
  }

  async health(env: Record<string, string | undefined> = this.runtime.env ?? process.env): Promise<HealthState> {
    const auth = this.authState(env);
    const circuit = this.http.breaker.state;
    return {
      state: !auth.configured ? "unconfigured" : circuit === "open" ? "unhealthy" : circuit === "half-open" ? "degraded" : "healthy",
      circuit,
      checkedAt: (this.runtime.now?.() ?? new Date()).toISOString(),
      detail: auth.reason,
    };
  }

  abstract fetchItems(query: TQuery, context?: AdapterFetchContext): Promise<AdapterResult>;

  protected assertConfigured(env?: Record<string, string | undefined>): void {
    const auth = this.authState(env);
    if (!auth.configured) {
      throw new AdapterConfigurationError(this.definition.id, `${this.definition.id} is unconfigured: ${auth.reason ?? "missing configuration"}`);
    }
  }

  protected cacheFor(input: {
    operation: string;
    query: unknown;
    rawBody: string;
    context?: AdapterFetchContext;
  }): CacheMetadata {
    const now = input.context?.now ? new Date(input.context.now) : this.runtime.now?.() ?? new Date();
    return createCacheMetadata({
      sourceId: this.definition.id,
      operation: input.operation,
      query: input.query,
      rawBody: input.rawBody,
      ttlMs: this.definition.freshness.ttlMs,
      fetchedAt: now,
      editorialDate: this.definition.freshness.editorialDateKey ? input.context?.editorialDate ?? now.toISOString().slice(0, 10) : undefined,
    });
  }

  protected item(input: {
    id: string;
    sourceUrl: string;
    title: unknown;
    summary: unknown;
    body?: unknown;
    publishedAt?: string;
    author?: unknown;
    licence: Licence;
    attribution: Attribution;
    reuseAllowed: boolean;
    cache: CacheMetadata;
    usageConstraints?: string[];
    fallbackUsed?: boolean;
    igdbGame?: IgdbGameFacts;
  }): SanitizedItem {
    return sanitizedItemSchema.parse({
      id: input.id,
      sourceId: this.definition.id,
      sourceUrl: input.sourceUrl,
      title: sanitizeUntrustedText(input.title, 500),
      summary: sanitizeUntrustedText(input.summary, 5000),
      body: input.body === undefined ? undefined : sanitizeUntrustedText(input.body, 20_000),
      publishedAt: input.publishedAt,
      fetchedAt: input.cache.fetchedAt,
      author: input.author === undefined ? undefined : sanitizeUntrustedText(input.author, 300),
      licence: input.licence,
      attribution: input.attribution,
      reuseAllowed: input.reuseAllowed,
      rawHash: input.cache.rawHash,
      cache: input.cache,
      usageConstraints: input.usageConstraints ?? [],
      fallbackUsed: input.fallbackUsed ?? false,
      igdbGame: input.igdbGame,
    });
  }

  protected result(input: {
    items: SanitizedItem[];
    cache?: CacheMetadata;
    skipped?: { id: string; reason: string }[];
    fallback?: { used: boolean; name?: string; reason?: string };
  }): AdapterResult {
    const health: HealthState = {
      state: this.http.breaker.state === "open" ? "unhealthy" : this.http.breaker.state === "half-open" ? "degraded" : "healthy",
      circuit: this.http.breaker.state,
      checkedAt: (this.runtime.now?.() ?? new Date()).toISOString(),
    };
    return adapterResultSchema.parse({
      items: input.items,
      cache: input.cache,
      rateLimit: this.http.rateLimitState(),
      health,
      skipped: input.skipped ?? [],
      fallback: input.fallback ?? { used: false },
    });
  }

  protected validate<T>(schema: z.ZodType<T>, value: unknown, operation: string): T {
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
      throw new AdapterValidationError(this.definition.id, `${this.definition.id} ${operation} response failed validation`, parsed.error.issues);
    }
    return parsed.data;
  }

  protected attribution(text: string, sourceUrl: string, author?: string, licence?: Licence): Attribution {
    return makeAttribution({
      text,
      sourceName: this.definition.name,
      sourceUrl,
      author,
      licence,
    });
  }
}

export function requireQueryString(value: unknown, field: string): string {
  const text = sanitizeUntrustedText(value, 500);
  if (!text) throw new AdapterValidationError("query", `${field} is required`, [{ field }]);
  return text;
}
