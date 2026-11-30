import { z } from "zod";
import { createCacheMetadata, queryHash, sha256Hex, stableStringify } from "./cache.ts";
import { HttpClient, identifyingUserAgent, type HttpRuntime } from "./http.ts";
import { sanitizeUntrustedText } from "./rights.ts";
import type { CacheMetadata, RateLimitPolicy } from "./types.ts";

export const IGDB_API_BASE_URL = "https://api.igdb.com/v4";
export const TWITCH_OAUTH_TOKEN_URL = "https://id.twitch.tv/oauth2/token";
export const IGDB_DEFAULT_TOKEN_EXPIRY_MARGIN_MS = 60_000;

export const igdbEndpoints = [
  "games",
  "covers",
  "screenshots",
  "artworks",
  "platforms",
  "genres",
  "franchises",
  "collections",
  "characters",
  "companies",
  "release_dates",
  "game_videos",
  "themes",
  "game_modes",
  "external_games",
  "websites",
  "search",
] as const;

export type IgdbEndpoint = (typeof igdbEndpoints)[number];
export type IgdbDumpEndpoint = Exclude<IgdbEndpoint, "search">;
export const igdbDumpEndpoints = igdbEndpoints.filter((endpoint): endpoint is IgdbDumpEndpoint => endpoint !== "search");

const referenceSchema = z.union([
  z.number().int(),
  z.object({ id: z.number().int() }).catchall(z.unknown()),
]);

const referenceArraySchema = z.array(referenceSchema).optional();
const optionalTimestampSchema = z.number().int().optional();

const entityBaseShape = {
  id: z.number().int(),
  name: z.string().optional(),
  slug: z.string().optional(),
  url: z.string().optional(),
  created_at: optionalTimestampSchema,
  updated_at: optionalTimestampSchema,
  checksum: z.string().optional(),
};

export const igdbGameSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
  summary: z.string().optional(),
  storyline: z.string().optional(),
  first_release_date: optionalTimestampSchema,
  rating: z.number().optional(),
  aggregated_rating: z.number().optional(),
  total_rating: z.number().optional(),
  rating_count: z.number().int().optional(),
  aggregated_rating_count: z.number().int().optional(),
  total_rating_count: z.number().int().optional(),
  category: z.number().int().optional(),
  status: z.number().int().optional(),
  cover: referenceSchema.optional(),
  screenshots: referenceArraySchema,
  artworks: referenceArraySchema,
  platforms: referenceArraySchema,
  genres: referenceArraySchema,
  franchises: referenceArraySchema,
  collections: referenceArraySchema,
  characters: referenceArraySchema,
  release_dates: referenceArraySchema,
  videos: referenceArraySchema,
  themes: referenceArraySchema,
  game_modes: referenceArraySchema,
  external_games: referenceArraySchema,
  websites: referenceArraySchema,
  involved_companies: referenceArraySchema,
}).catchall(z.unknown());

export const igdbCoverSchema = z.object({
  ...entityBaseShape,
  alpha_channel: z.boolean().optional(),
  animated: z.boolean().optional(),
  game: referenceSchema.optional(),
  height: z.number().int().optional(),
  image_id: z.string().optional(),
  width: z.number().int().optional(),
}).catchall(z.unknown());

export const igdbScreenshotSchema = z.object({
  ...entityBaseShape,
  game: referenceSchema.optional(),
  height: z.number().int().optional(),
  image_id: z.string().optional(),
  width: z.number().int().optional(),
}).catchall(z.unknown());

export const igdbArtworkSchema = z.object({
  ...entityBaseShape,
  alpha_channel: z.boolean().optional(),
  animated: z.boolean().optional(),
  artwork_type: referenceSchema.optional(),
  game: referenceSchema.optional(),
  height: z.number().int().optional(),
  image_id: z.string().optional(),
  width: z.number().int().optional(),
}).catchall(z.unknown());

export const igdbPlatformSchema = z.object({
  ...entityBaseShape,
  abbreviation: z.string().optional(),
  alternative_name: z.string().optional(),
  generation: z.number().int().optional(),
  platform_family: referenceSchema.optional(),
  platform_logo: referenceSchema.optional(),
  platform_type: referenceSchema.optional(),
  summary: z.string().optional(),
  versions: referenceArraySchema,
  websites: referenceArraySchema,
}).catchall(z.unknown());

export const igdbGenreSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
}).catchall(z.unknown());

export const igdbFranchiseSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
  games: referenceArraySchema,
}).catchall(z.unknown());

export const igdbCollectionSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
  games: referenceArraySchema,
  type: referenceSchema.optional(),
}).catchall(z.unknown());

export const igdbCharacterSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
  description: z.string().optional(),
  gender: referenceSchema.optional(),
  mug_shot: referenceSchema.optional(),
  species: referenceSchema.optional(),
  games: referenceArraySchema,
}).catchall(z.unknown());

export const igdbCompanySchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
  description: z.string().optional(),
  start_date: optionalTimestampSchema,
  logo: referenceSchema.optional(),
  developed: referenceArraySchema,
  published: referenceArraySchema,
  parent: referenceSchema.optional(),
  status: referenceSchema.optional(),
  websites: referenceArraySchema,
}).catchall(z.unknown());

export const igdbReleaseDateSchema = z.object({
  ...entityBaseShape,
  category: z.number().int().optional(),
  date: optionalTimestampSchema,
  game: referenceSchema.optional(),
  human: z.string().optional(),
  platform: referenceSchema.optional(),
  region: z.number().int().optional(),
  status: referenceSchema.optional(),
}).catchall(z.unknown());

export const igdbGameVideoSchema = z.object({
  ...entityBaseShape,
  game: referenceSchema.optional(),
  name: z.string().optional(),
  video_id: z.string().optional(),
}).catchall(z.unknown());

export const igdbThemeSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
}).catchall(z.unknown());

export const igdbGameModeSchema = z.object({
  ...entityBaseShape,
  name: z.string().min(1),
}).catchall(z.unknown());

export const igdbExternalGameSchema = z.object({
  ...entityBaseShape,
  category: z.number().int().optional(),
  external_game_source: referenceSchema.optional(),
  game: referenceSchema.optional(),
  uid: z.string().optional(),
}).catchall(z.unknown());

export const igdbWebsiteSchema = z.object({
  ...entityBaseShape,
  category: z.number().int().optional(),
  game: referenceSchema.optional(),
  trusted: z.boolean().optional(),
  type: referenceSchema.optional(),
}).catchall(z.unknown());

export const igdbSearchResultSchema = z.object({
  ...entityBaseShape,
  alternative_name: z.string().optional(),
  character: referenceSchema.optional(),
  company: referenceSchema.optional(),
  game: referenceSchema.optional(),
  platform: referenceSchema.optional(),
  published_at: optionalTimestampSchema,
}).catchall(z.unknown());

export const igdbEndpointSchemas = {
  games: igdbGameSchema,
  covers: igdbCoverSchema,
  screenshots: igdbScreenshotSchema,
  artworks: igdbArtworkSchema,
  platforms: igdbPlatformSchema,
  genres: igdbGenreSchema,
  franchises: igdbFranchiseSchema,
  collections: igdbCollectionSchema,
  characters: igdbCharacterSchema,
  companies: igdbCompanySchema,
  release_dates: igdbReleaseDateSchema,
  game_videos: igdbGameVideoSchema,
  themes: igdbThemeSchema,
  game_modes: igdbGameModeSchema,
  external_games: igdbExternalGameSchema,
  websites: igdbWebsiteSchema,
  search: igdbSearchResultSchema,
} as const;

export type IgdbEntity<TEndpoint extends IgdbEndpoint> = z.infer<(typeof igdbEndpointSchemas)[TEndpoint]>;
export type IgdbGame = z.infer<typeof igdbGameSchema>;
export type IgdbCover = z.infer<typeof igdbCoverSchema>;
export type IgdbScreenshot = z.infer<typeof igdbScreenshotSchema>;
export type IgdbArtwork = z.infer<typeof igdbArtworkSchema>;
export type IgdbPlatform = z.infer<typeof igdbPlatformSchema>;
export type IgdbGenre = z.infer<typeof igdbGenreSchema>;
export type IgdbFranchise = z.infer<typeof igdbFranchiseSchema>;
export type IgdbCollection = z.infer<typeof igdbCollectionSchema>;
export type IgdbCharacter = z.infer<typeof igdbCharacterSchema>;
export type IgdbCompany = z.infer<typeof igdbCompanySchema>;
export type IgdbReleaseDate = z.infer<typeof igdbReleaseDateSchema>;
export type IgdbGameVideo = z.infer<typeof igdbGameVideoSchema>;
export type IgdbTheme = z.infer<typeof igdbThemeSchema>;
export type IgdbGameMode = z.infer<typeof igdbGameModeSchema>;
export type IgdbExternalGame = z.infer<typeof igdbExternalGameSchema>;
export type IgdbWebsite = z.infer<typeof igdbWebsiteSchema>;
export type IgdbSearchResult = z.infer<typeof igdbSearchResultSchema>;

export const igdbDataDumpListEntrySchema = z.object({
  endpoint: z.string().min(1),
  file_name: z.string().min(1),
  updated_at: z.number().int(),
}).catchall(z.unknown());

export const igdbDataDumpDetailsSchema = z.object({
  s3_url: z.string().min(1),
  endpoint: z.string().min(1),
  file_name: z.string().min(1),
  size_bytes: z.number().int().nonnegative().optional(),
  updated_at: z.number().int(),
  schema_version: z.string().min(1),
  schema: z.record(z.string(), z.string()),
}).catchall(z.unknown());

export type IgdbDataDumpListEntry = z.infer<typeof igdbDataDumpListEntrySchema>;
export type IgdbDataDumpDetails = z.infer<typeof igdbDataDumpDetailsSchema>;

export interface IgdbQueryInput {
  fields?: readonly string[];
  search?: string;
  where?: string | readonly string[];
  sort?: string;
  limit?: number;
  offset?: number;
  exclude?: readonly string[];
  ids?: readonly number[];
}

export interface BuiltIgdbQuery {
  body: string;
  normalized: {
    fields: string[];
    search?: string;
    where: string[];
    sort?: string;
    limit?: number;
    offset?: number;
    exclude: string[];
    ids: number[];
  };
}

export interface IgdbApiResponse<TEntity> {
  endpoint: IgdbEndpoint;
  data: TEntity[];
  request: {
    url: string;
    body: string;
  };
  response: {
    status: number;
    url: string;
  };
  cache: CacheMetadata;
  hashes: {
    queryHash: string;
    rawHash: string;
    normalizedQueryHash: string;
  };
}

export interface IgdbDataDumpDisabledResult {
  enabled: false;
  status: "feature-disabled";
  reason: string;
}

export interface IgdbDataDumpSuccessResult<TData> {
  enabled: true;
  status: "ok";
  data: TData;
  cache: CacheMetadata;
}

export type IgdbDataDumpResult<TData> = IgdbDataDumpDisabledResult | IgdbDataDumpSuccessResult<TData>;

export class IgdbQueryValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IgdbQueryValidationError";
  }
}

export class IgdbApiError extends Error {
  readonly operation: string;
  readonly status?: number;

  constructor(operation: string, message: string, status?: number) {
    super(`IGDB ${operation} failed: ${message}`);
    this.name = "IgdbApiError";
    this.operation = operation;
    this.status = status;
  }
}

const fieldPattern = /^(?:\*|[A-Za-z][A-Za-z0-9_]*(?:\.(?:[A-Za-z][A-Za-z0-9_]*|\*))*)$/;
const sortPattern = /^[A-Za-z][A-Za-z0-9_.]*(?:\s+(?:asc|desc))?$/i;
const forbiddenClausePattern = /[;\r\n\u0000-\u001f\u007f]|--|\/\*|\*\//;

function validateFieldList(values: readonly string[] | undefined, clause: "fields" | "exclude"): string[] {
  const output: string[] = [];
  for (const value of values ?? []) {
    const trimmed = value.trim();
    if (!fieldPattern.test(trimmed)) {
      throw new IgdbQueryValidationError(`Invalid IGDB ${clause} entry`);
    }
    output.push(trimmed);
  }
  return [...new Set(output)];
}

function validateWhere(values: string | readonly string[] | undefined): string[] {
  const clauses = typeof values === "string" ? [values] : [...(values ?? [])];
  const output: string[] = [];
  for (const clause of clauses) {
    const trimmed = clause.trim().replace(/\s+/g, " ");
    if (!trimmed || trimmed.length > 1_000 || forbiddenClausePattern.test(trimmed)) {
      throw new IgdbQueryValidationError("Invalid or unsafe IGDB where clause");
    }
    output.push(trimmed);
  }
  return output;
}

export function escapeIgdbSearchText(value: string, maxLength = 100): string {
  const normalized = sanitizeUntrustedText(value, maxLength)
    .replace(/[;\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return normalized.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}

export function buildIgdbQuery(input: IgdbQueryInput = {}): BuiltIgdbQuery {
  const fields = validateFieldList(input.fields, "fields");
  const exclude = validateFieldList(input.exclude, "exclude");
  const where = validateWhere(input.where);
  const ids = [...new Set((input.ids ?? []).map((id) => {
    if (!Number.isInteger(id) || id <= 0) throw new IgdbQueryValidationError("IGDB ids must be positive integers");
    return id;
  }))].sort((a, b) => a - b);
  if (ids.length > 500) throw new IgdbQueryValidationError("IGDB id queries are capped at 500 ids");

  if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 500)) {
    throw new IgdbQueryValidationError("IGDB limit must be an integer from 1 through 500");
  }
  if (input.offset !== undefined && (!Number.isInteger(input.offset) || input.offset < 0 || input.offset > 100_000)) {
    throw new IgdbQueryValidationError("IGDB offset must be an integer from 0 through 100000");
  }

  let sort: string | undefined;
  if (input.sort !== undefined) {
    const normalizedSort = input.sort.trim().replace(/\s+/g, " ");
    if (!sortPattern.test(normalizedSort)) throw new IgdbQueryValidationError("Invalid IGDB sort clause");
    sort = normalizedSort;
  }

  const search = input.search === undefined ? undefined : escapeIgdbSearchText(input.search);
  const statements: string[] = [];
  if (search) statements.push(`search "${search}";`);
  statements.push(`fields ${fields.length > 0 ? fields.join(",") : "*"};`);
  if (exclude.length > 0) statements.push(`exclude ${exclude.join(",")};`);

  const whereClauses = [...where];
  if (ids.length === 1) whereClauses.unshift(`id = ${ids[0]}`);
  if (ids.length > 1) whereClauses.unshift(`id = (${ids.join(",")})`);
  if (whereClauses.length > 0) {
    statements.push(`where ${whereClauses.map((clause) => `(${clause})`).join(" & ")};`);
  }
  if (sort) statements.push(`sort ${sort};`);
  if (input.limit !== undefined) statements.push(`limit ${input.limit};`);
  if (input.offset !== undefined) statements.push(`offset ${input.offset};`);

  return {
    body: `${statements.join(" ")}\n`,
    normalized: {
      fields,
      ...(search ? { search } : {}),
      where,
      ...(sort ? { sort } : {}),
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
      ...(input.offset !== undefined ? { offset: input.offset } : {}),
      exclude,
      ids,
    },
  };
}

export interface IgdbApiClientOptions extends HttpRuntime {
  clientId: string;
  clientSecret: string;
  env?: Record<string, string | undefined>;
  http?: HttpClient;
  apiBaseUrl?: string;
  oauthTokenUrl?: string;
  tokenExpiryMarginMs?: number;
  cacheTtlMs?: number;
  userAgent?: string;
  rateLimit?: RateLimitPolicy;
}

interface TokenState {
  accessToken: string;
  expiresAtMs: number;
}

const twitchTokenSchema = z.object({
  access_token: z.string().min(1),
  token_type: z.string().min(1),
  expires_in: z.number().positive(),
});

const dataDumpDisabledReason = "IGDB data dumps are feature-disabled unless IGDB_DATA_DUMPS_ENABLED is exactly true. Formal data partner access is still required.";

export class IgdbApiClient {
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly env?: Record<string, string | undefined>;
  private readonly http: HttpClient;
  private readonly now: () => Date;
  private readonly apiBaseUrl: string;
  private readonly oauthTokenUrl: string;
  private readonly tokenExpiryMarginMs: number;
  private readonly cacheTtlMs: number;
  private token?: TokenState;
  private tokenRequest?: Promise<string>;

  constructor(options: IgdbApiClientOptions) {
    if (!options.clientId.trim() || !options.clientSecret.trim()) {
      throw new IgdbApiError("configuration", "Twitch client credentials are required");
    }
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
    this.env = options.env;
    this.now = options.now ?? (() => new Date());
    this.apiBaseUrl = (options.apiBaseUrl ?? IGDB_API_BASE_URL).replace(/\/+$/, "");
    this.oauthTokenUrl = options.oauthTokenUrl ?? TWITCH_OAUTH_TOKEN_URL;
    this.tokenExpiryMarginMs = options.tokenExpiryMarginMs ?? IGDB_DEFAULT_TOKEN_EXPIRY_MARGIN_MS;
    this.cacheTtlMs = options.cacheTtlMs ?? 86_400_000;
    this.http = options.http ?? new HttpClient({
      fetch: options.fetch,
      now: options.now,
      random: options.random,
      sleep: options.sleep,
      userAgent: options.userAgent ?? identifyingUserAgent("DVNT-Editorial", options.env?.DVNT_EDITORIAL_CONTACT),
      rateLimit: options.rateLimit ?? {
        maxRequests: 4,
        windowMs: 1_000,
        minIntervalMs: 250,
        maxConcurrent: 1,
        published: true,
        note: "IGDB publishes four requests per second; DVNT uses one open request conservatively.",
      },
      timeoutMs: 15_000,
      maxBytes: 3_000_000,
      maxRedirects: 3,
      retry: {
        maxAttempts: 4,
        baseDelayMs: 250,
        maxDelayMs: 2_000,
        retryOnStatuses: [408, 425, 429, 500, 502, 503, 504],
      },
    });
  }

  rateLimitState() {
    return this.http.rateLimitState();
  }

  async query<TEndpoint extends IgdbEndpoint>(endpoint: TEndpoint, input: IgdbQueryInput = {}): Promise<IgdbApiResponse<IgdbEntity<TEndpoint>>> {
    if (!igdbEndpoints.includes(endpoint)) throw new IgdbQueryValidationError("Unknown IGDB endpoint");
    const built = buildIgdbQuery(input);
    const operation = endpoint;
    try {
      const token = await this.accessToken();
      const url = `${this.apiBaseUrl}/${endpoint}`;
      const { data, response } = await this.http.requestJson<unknown>(url, {
        method: "POST",
        headers: {
          "Client-ID": this.clientId,
          Authorization: `Bearer ${token}`,
          "content-type": "text/plain",
        },
        body: built.body,
      });
      const schema = igdbEndpointSchemas[endpoint];
      const parsed = z.array(schema).safeParse(data);
      if (!parsed.success) throw new IgdbApiError(operation, "response failed validation");
      const cache = createCacheMetadata({
        sourceId: "igdb",
        operation,
        query: { endpoint, query: built.normalized },
        rawBody: response.bodyText,
        ttlMs: this.cacheTtlMs,
        fetchedAt: this.now(),
      });
      return {
        endpoint,
        data: parsed.data as IgdbEntity<TEndpoint>[],
        request: { url, body: built.body },
        response: { status: response.status, url: response.url },
        cache,
        hashes: {
          queryHash: cache.queryHash,
          rawHash: sha256Hex(response.bodyText),
          normalizedQueryHash: queryHash(built.normalized),
        },
      };
    } catch (error) {
      throw this.sanitizedError(operation, error);
    }
  }

  async games(input: IgdbQueryInput = {}) { return this.query("games", input); }
  async covers(input: IgdbQueryInput = {}) { return this.query("covers", input); }
  async screenshots(input: IgdbQueryInput = {}) { return this.query("screenshots", input); }
  async artworks(input: IgdbQueryInput = {}) { return this.query("artworks", input); }
  async platforms(input: IgdbQueryInput = {}) { return this.query("platforms", input); }
  async genres(input: IgdbQueryInput = {}) { return this.query("genres", input); }
  async franchises(input: IgdbQueryInput = {}) { return this.query("franchises", input); }
  async collections(input: IgdbQueryInput = {}) { return this.query("collections", input); }
  async characters(input: IgdbQueryInput = {}) { return this.query("characters", input); }
  async companies(input: IgdbQueryInput = {}) { return this.query("companies", input); }
  async releaseDates(input: IgdbQueryInput = {}) { return this.query("release_dates", input); }
  async gameVideos(input: IgdbQueryInput = {}) { return this.query("game_videos", input); }
  async themes(input: IgdbQueryInput = {}) { return this.query("themes", input); }
  async gameModes(input: IgdbQueryInput = {}) { return this.query("game_modes", input); }
  async externalGames(input: IgdbQueryInput = {}) { return this.query("external_games", input); }
  async websites(input: IgdbQueryInput = {}) { return this.query("websites", input); }
  async search(input: IgdbQueryInput = {}) { return this.query("search", input); }

  async listDataDumps(): Promise<IgdbDataDumpResult<IgdbDataDumpListEntry[]>> {
    if (!this.dataDumpsEnabled()) {
      return { enabled: false, status: "feature-disabled", reason: dataDumpDisabledReason };
    }
    const operation = "data-dumps-list";
    try {
      const { data, response } = await this.authedGet(`${this.apiBaseUrl}/dumps`);
      const parsed = z.array(igdbDataDumpListEntrySchema).safeParse(data);
      if (!parsed.success) throw new IgdbApiError(operation, "response failed validation");
      return {
        enabled: true,
        status: "ok",
        data: parsed.data,
        cache: this.dumpCache(operation, { endpoint: "dumps" }, response.bodyText),
      };
    } catch (error) {
      throw this.sanitizedError(operation, error);
    }
  }

  async getDataDump(endpoint: IgdbDumpEndpoint): Promise<IgdbDataDumpResult<IgdbDataDumpDetails>> {
    if (!this.dataDumpsEnabled()) {
      return { enabled: false, status: "feature-disabled", reason: dataDumpDisabledReason };
    }
    if (!(igdbDumpEndpoints as readonly string[]).includes(endpoint)) {
      throw new IgdbQueryValidationError("Unknown or unsupported IGDB data dump endpoint");
    }
    const operation = `data-dump-${endpoint}`;
    try {
      const { data, response } = await this.authedGet(`${this.apiBaseUrl}/dumps/${endpoint}`);
      const parsed = igdbDataDumpDetailsSchema.safeParse(data);
      if (!parsed.success) throw new IgdbApiError(operation, "response failed validation");
      return {
        enabled: true,
        status: "ok",
        data: parsed.data,
        cache: this.dumpCache(operation, { endpoint }, response.bodyText),
      };
    } catch (error) {
      throw this.sanitizedError(operation, error);
    }
  }

  private dataDumpsEnabled(): boolean {
    return (this.env ?? process.env).IGDB_DATA_DUMPS_ENABLED === "true";
  }

  private async authedGet(url: string) {
    const token = await this.accessToken();
    return this.http.requestJson<unknown>(url, {
      method: "GET",
      headers: {
        "Client-ID": this.clientId,
        Authorization: `Bearer ${token}`,
      },
    });
  }

  private dumpCache(operation: string, query: unknown, rawBody: string): CacheMetadata {
    return createCacheMetadata({
      sourceId: "igdb",
      operation,
      query,
      rawBody,
      ttlMs: this.cacheTtlMs,
      fetchedAt: this.now(),
    });
  }

  private async accessToken(): Promise<string> {
    const current = this.now().getTime();
    if (this.token && current < this.token.expiresAtMs - this.tokenExpiryMarginMs) {
      return this.token.accessToken;
    }
    if (!this.tokenRequest) {
      this.tokenRequest = this.requestToken().finally(() => {
        this.tokenRequest = undefined;
      });
    }
    return this.tokenRequest;
  }

  private async requestToken(): Promise<string> {
    const body = new URLSearchParams({
      client_id: this.clientId,
      client_secret: this.clientSecret,
      grant_type: "client_credentials",
    }).toString();
    try {
      const { data } = await this.http.requestJson<unknown>(this.oauthTokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
      });
      const parsed = twitchTokenSchema.safeParse(data);
      if (!parsed.success || parsed.data.token_type.toLowerCase() !== "bearer") {
        throw new IgdbApiError("oauth-token", "token response failed validation");
      }
      const expiresAtMs = this.now().getTime() + Math.floor(parsed.data.expires_in * 1_000);
      this.token = { accessToken: parsed.data.access_token, expiresAtMs };
      return parsed.data.access_token;
    } catch (error) {
      throw this.sanitizedError("oauth-token", error);
    }
  }

  private sanitizedError(operation: string, error: unknown): IgdbApiError {
    if (error instanceof IgdbApiError) {
      return new IgdbApiError(operation, this.redact(error.message.replace(/^IGDB [^:]+ failed: /, "")), error.status);
    }
    const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number"
      ? error.status
      : undefined;
    const message = error instanceof Error ? error.message : "request failed";
    return new IgdbApiError(operation, this.redact(message), status);
  }

  private redact(message: string): string {
    let output = message.replace(/Bearer\s+[^\s,;]+/gi, "Bearer [redacted]");
    for (const secret of [this.clientSecret, this.clientId, this.token?.accessToken]) {
      if (secret) output = output.split(secret).join("[redacted-credential]");
    }
    output = output.replace(/(access_token|client_secret|client_id)=([^\s&]+)/gi, "$1=[redacted]");
    return output;
  }
}

export function igdbDedupeHash(input: { endpoint: IgdbEndpoint; query?: IgdbQueryInput; rows?: unknown }): string {
  return sha256Hex(stableStringify({
    endpoint: input.endpoint,
    query: input.query ? buildIgdbQuery(input.query).normalized : null,
    rows: input.rows ?? null,
  }));
}
