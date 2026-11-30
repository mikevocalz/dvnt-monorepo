/**
 * Testable IGDB synchronization core.
 *
 * The module never returns or logs OAuth tokens, Twitch client secrets,
 * authorization headers, or presigned media/data URLs. IGDB standard API
 * traffic is serialized and paced to at most four requests per second.
 */

export type Row = Record<string, unknown>;
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type SleepLike = (ms: number) => Promise<void>;
export type NowLike = () => number;

export type QueryResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export interface IgdbStore {
  insertSyncRun(row: Row): Promise<Row>;
  updateSyncRun(runId: string, patch: Row): Promise<void>;
  getEndpointState(endpoint: string): Promise<Row | null>;
  upsertEndpointState(row: Row): Promise<void>;
  insertEndpointHistory(row: Row): Promise<void>;
  insertSyncEvent(row: Row): Promise<void>;
  upsertRows(table: string, rows: Row[], conflictTarget: string): Promise<void>;
  deleteRowsIn(table: string, column: string, values: number[]): Promise<void>;
  claimSyncLease(
    runId: string,
    endpoint: string | null,
    ttlSeconds: number,
  ): Promise<boolean>;
  releaseSyncLease(runId: string): Promise<void>;
}

export const IGDB_ENDPOINTS = [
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
  "involved_companies",
  "release_dates",
  "game_videos",
  "themes",
  "game_modes",
  "external_games",
  "websites",
] as const;

export type IgdbEndpoint = typeof IGDB_ENDPOINTS[number];

const ENDPOINT_CONFIG: Record<IgdbEndpoint, {
  table: string;
  cursorField: "updated_at" | "id";
}> = {
  games: { table: "igdb_games", cursorField: "updated_at" },
  covers: { table: "igdb_covers", cursorField: "id" },
  screenshots: { table: "igdb_screenshots", cursorField: "id" },
  artworks: { table: "igdb_artworks", cursorField: "id" },
  platforms: { table: "igdb_platforms", cursorField: "updated_at" },
  genres: { table: "igdb_genres", cursorField: "updated_at" },
  franchises: { table: "igdb_franchises", cursorField: "updated_at" },
  collections: { table: "igdb_collections", cursorField: "updated_at" },
  characters: { table: "igdb_characters", cursorField: "updated_at" },
  companies: { table: "igdb_companies", cursorField: "updated_at" },
  involved_companies: {
    table: "igdb_involved_companies",
    cursorField: "updated_at",
  },
  release_dates: { table: "igdb_release_dates", cursorField: "updated_at" },
  game_videos: { table: "igdb_game_videos", cursorField: "id" },
  themes: { table: "igdb_themes", cursorField: "updated_at" },
  game_modes: { table: "igdb_game_modes", cursorField: "updated_at" },
  external_games: { table: "igdb_external_games", cursorField: "updated_at" },
  websites: { table: "igdb_websites", cursorField: "id" },
};

const DEFAULT_API_BASE_URL = "https://api.igdb.com/v4";
const DEFAULT_TOKEN_URL = "https://id.twitch.tv/oauth2/token";
const DEFAULT_BATCH_SIZE = 200;
const MAX_BATCH_SIZE = 500;
const MAX_PAGES = 10;
const DEFAULT_MAX_PAGES = 2;
const RATE_LIMIT_INTERVAL_MS = 250;
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;
const MAX_REQUEST_BODY_BYTES = 16 * 1024;
const MAX_RETRIES = 3;
const TOKEN_EXPIRY_MARGIN_MS = 5 * 60 * 1000;
const SYNC_LEASE_TTL_SECONDS = 600;

export interface IgdbConfig {
  cronSecret: string;
  serviceSecret: string;
  clientId: string;
  clientSecret: string;
  dataDumpsEnabled: boolean;
  apiBaseUrl: string;
  tokenUrl: string;
}

export interface IgdbDeps extends IgdbConfig {
  store: IgdbStore;
  fetcher?: FetchLike;
  sleep?: SleepLike;
  now?: NowLike;
  random?: () => number;
  captureError?: (error: unknown, context: Row) => void | Promise<void>;
  maxPages?: number;
  batchSize?: number;
}

export class IgdbApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(code: string, status = 0) {
    super(code);
    this.name = "IgdbApiError";
    this.code = code;
    this.status = status;
  }
}

export function resolveIgdbConfig(
  env: Record<string, string | undefined>,
): IgdbConfig {
  return {
    cronSecret: env.EDITORIAL_CRON_SECRET || "",
    serviceSecret: env.EDITORIAL_SERVICE_SECRET || "",
    clientId: env.TWITCH_CLIENT_ID || env.IGDB_CLIENT_ID || "",
    clientSecret: env.TWITCH_CLIENT_SECRET || env.IGDB_CLIENT_SECRET || "",
    dataDumpsEnabled:
      (env.IGDB_DATA_DUMPS_ENABLED || "").trim().toLowerCase() === "true",
    apiBaseUrl: (env.IGDB_API_BASE_URL || DEFAULT_API_BASE_URL).replace(
      /\/$/,
      "",
    ),
    tokenUrl: env.TWITCH_OAUTH_TOKEN_URL || DEFAULT_TOKEN_URL,
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function secretsEqual(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedBytes = new TextEncoder().encode(provided);
  const expectedBytes = new TextEncoder().encode(expected);
  const length = Math.max(providedBytes.length, expectedBytes.length);
  let diff = providedBytes.length ^ expectedBytes.length;
  for (let index = 0; index < length; index += 1) {
    diff |= (providedBytes[index] ?? 0) ^ (expectedBytes[index] ?? 0);
  }
  return diff === 0;
}

function isEndpoint(value: unknown): value is IgdbEndpoint {
  return typeof value === "string" &&
    (IGDB_ENDPOINTS as readonly string[]).includes(value);
}

function boundedInteger(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const numeric = Number(value);
  if (!Number.isSafeInteger(numeric)) return fallback;
  return Math.max(min, Math.min(max, numeric));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (
    typeof value === "string" && value.trim() && Number.isFinite(Number(value))
  ) return Number(value);
  return null;
}

function integerValue(value: unknown): number | null {
  const numeric = numberValue(value);
  return numeric !== null && Number.isSafeInteger(numeric) ? numeric : null;
}

function booleanValue(value: unknown): boolean | null {
  if (typeof value === "boolean") return value;
  if (value === 1) return true;
  if (value === 0) return false;
  return null;
}

function timestampIso(value: unknown): string | null {
  if (
    typeof value === "string" && value.trim() &&
    !/^\d+(\.\d+)?$/.test(value.trim())
  ) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }
  const numeric = numberValue(value);
  if (numeric === null || numeric <= 0) return null;
  const milliseconds = numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
  if (!Number.isFinite(milliseconds)) return null;
  return new Date(milliseconds).toISOString();
}

function relationId(value: unknown): number | null {
  const direct = integerValue(value);
  if (direct !== null && direct > 0) return direct;
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const nested = integerValue((value as Row).id);
    if (nested !== null && nested > 0) return nested;
  }
  return null;
}

function relationIds(value: unknown): number[] {
  if (!Array.isArray(value)) {
    const single = relationId(value);
    return single === null ? [] : [single];
  }
  return Array.from(
    new Set(
      value.map(relationId).filter((id): id is number => id !== null && id > 0),
    ),
  );
}

function mediaUrl(value: unknown): string | null {
  const url = cleanString(value);
  if (!url) return null;
  if (url.startsWith("//")) return `https:${url}`;
  if (/^https:\/\//i.test(url)) return url;
  return null;
}

function playbackUrl(videoId: unknown): string | null {
  const id = cleanString(videoId);
  if (!id || !/^[A-Za-z0-9_-]{1,80}$/.test(id)) return null;
  return `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`;
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    const object = value as Row;
    return `{${
      Object.keys(object).sort().map((key) =>
        `${JSON.stringify(key)}:${stableStringify(object[key])}`
      ).join(",")
    }}`;
  }
  return JSON.stringify(value) ?? "null";
}

export async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(hash)).map((byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");
}

function validateRawRows(data: unknown, maxRows: number): Row[] {
  if (!Array.isArray(data)) throw new IgdbApiError("igdb_response_not_array");
  if (data.length > maxRows) {
    throw new IgdbApiError("igdb_response_too_many_rows");
  }
  for (const row of data) {
    if (typeof row !== "object" || row === null || Array.isArray(row)) {
      throw new IgdbApiError("igdb_response_invalid_row");
    }
    const id = integerValue((row as Row).id);
    if (id === null || id <= 0) {
      throw new IgdbApiError("igdb_response_invalid_row");
    }
  }
  return data as Row[];
}

function baseNormalized(
  row: Row,
  runId: string | null,
  payloadChecksum: string,
): Row {
  return {
    igdb_id: integerValue(row.id),
    igdb_created_at: timestampIso(row.created_at),
    igdb_updated_at: timestampIso(row.updated_at),
    checksum: cleanString(row.checksum),
    payload_checksum: payloadChecksum,
    raw_payload: row,
    sync_run_id: runId,
    last_synced_at: new Date().toISOString(),
  };
}

function namedNormalized(
  row: Row,
  runId: string | null,
  payloadChecksum: string,
): Row | null {
  const name = cleanString(row.name);
  if (!name) return null;
  return {
    ...baseNormalized(row, runId, payloadChecksum),
    slug: cleanString(row.slug),
    name,
    url: cleanString(row.url),
  };
}

function normalizeOne(
  endpoint: IgdbEndpoint,
  row: Row,
  runId: string | null,
  payloadChecksum: string,
): Row | null {
  if (endpoint === "games") {
    const name = cleanString(row.name);
    if (!name) return null;
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      slug: cleanString(row.slug),
      name,
      summary: cleanString(row.summary),
      storyline: cleanString(row.storyline),
      first_release_at: timestampIso(row.first_release_date),
      rating: numberValue(row.rating),
      rating_count: integerValue(row.rating_count),
      aggregated_rating: numberValue(row.aggregated_rating),
      aggregated_rating_count: integerValue(row.aggregated_rating_count),
      total_rating: numberValue(row.total_rating),
      total_rating_count: integerValue(row.total_rating_count),
      popularity: numberValue(row.popularity),
      hypes: integerValue(row.hypes),
      follows: integerValue(row.follows),
      status: integerValue(row.status),
      category: integerValue(row.category),
      version_parent_igdb_id: relationId(row.version_parent),
      parent_game_igdb_id: relationId(row.parent_game),
      url: cleanString(row.url),
    };
  }

  if (
    endpoint === "covers" || endpoint === "screenshots" ||
    endpoint === "artworks"
  ) {
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      game_id: relationId(row.game),
      image_id: cleanString(row.image_id),
      url: mediaUrl(row.url),
      width: integerValue(row.width),
      height: integerValue(row.height),
    };
  }

  if (endpoint === "platforms") {
    const named = namedNormalized(row, runId, payloadChecksum);
    if (!named) return null;
    return {
      ...named,
      abbreviation: cleanString(row.abbreviation),
      generation: integerValue(row.generation),
      summary: cleanString(row.summary),
    };
  }

  if (
    endpoint === "genres" || endpoint === "franchises" ||
    endpoint === "collections" || endpoint === "themes" ||
    endpoint === "game_modes"
  ) {
    return namedNormalized(row, runId, payloadChecksum);
  }

  if (endpoint === "characters") {
    const named = namedNormalized(row, runId, payloadChecksum);
    if (!named) return null;
    return {
      ...named,
      description: cleanString(row.description),
      gender: integerValue(row.gender),
      species: integerValue(row.species),
    };
  }

  if (endpoint === "companies") {
    const named = namedNormalized(row, runId, payloadChecksum);
    if (!named) return null;
    return {
      ...named,
      description: cleanString(row.description),
      country: integerValue(row.country),
      start_date: timestampIso(row.start_date),
    };
  }

  if (endpoint === "involved_companies") {
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      game_id: relationId(row.game),
      company_id: relationId(row.company),
      developer: booleanValue(row.developer),
      publisher: booleanValue(row.publisher),
      porting: booleanValue(row.porting),
      supporting: booleanValue(row.supporting),
    };
  }

  if (endpoint === "release_dates") {
    const releaseAt = timestampIso(row.date);
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      game_id: relationId(row.game),
      platform_id: relationId(row.platform),
      release_at: releaseAt,
      release_date: releaseAt ? releaseAt.slice(0, 10) : null,
      human: cleanString(row.human),
      release_month: integerValue(row.m),
      release_year: integerValue(row.y),
      region: integerValue(row.region),
      status: integerValue(row.status),
      category: integerValue(row.category),
    };
  }

  if (endpoint === "game_videos") {
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      game_id: relationId(row.game),
      name: cleanString(row.name),
      video_id: cleanString(row.video_id),
      playback_url: playbackUrl(row.video_id),
    };
  }

  if (endpoint === "external_games") {
    return {
      ...baseNormalized(row, runId, payloadChecksum),
      game_id: relationId(row.game),
      external_category: integerValue(row.category),
      external_media: integerValue(row.media),
      name: cleanString(row.name),
      uid: cleanString(row.uid),
      url: cleanString(row.url),
      year: integerValue(row.year),
    };
  }

  const websiteUrl = cleanString(row.url);
  if (!websiteUrl) return null;
  return {
    ...baseNormalized(row, runId, payloadChecksum),
    game_id: relationId(row.game),
    category: integerValue(row.category),
    trusted: booleanValue(row.trusted),
    url: websiteUrl,
  };
}

export async function normalizeEndpointRows(
  endpoint: IgdbEndpoint,
  rawRows: Row[],
  runId: string | null,
): Promise<{ rows: Row[]; invalid: number }> {
  const rows: Row[] = [];
  let invalid = 0;
  for (const raw of rawRows) {
    const checksum = await sha256Hex(stableStringify(raw));
    const normalized = normalizeOne(endpoint, raw, runId, checksum);
    if (normalized && integerValue(normalized.igdb_id) !== null) {
      rows.push(normalized);
    } else invalid += 1;
  }
  return { rows: dedupeRows(rows, "igdb_id"), invalid };
}

function dedupeRows(rows: Row[], key: string): Row[] {
  const byKey = new Map<string, Row>();
  for (const row of rows) {
    const value = row[key];
    if (value !== null && value !== undefined) byKey.set(String(value), row);
  }
  return Array.from(byKey.values());
}

function chunks<T>(rows: T[], size: number): T[][] {
  const output: T[][] = [];
  for (let index = 0; index < rows.length; index += size) {
    output.push(rows.slice(index, index + size));
  }
  return output;
}

async function upsertInChunks(
  store: IgdbStore,
  table: string,
  rows: Row[],
  conflictTarget: string,
  chunkSize = 100,
): Promise<void> {
  for (const batch of chunks(rows, Math.max(1, Math.min(200, chunkSize)))) {
    if (batch.length) await store.upsertRows(table, batch, conflictTarget);
  }
}

function relationRowsFromGames(
  rawRows: Row[],
  runId: string,
): Map<string, Row[]> {
  const output = new Map<string, Row[]>();
  const push = (
    table: string,
    keyName: string,
    gameId: number,
    relatedId: number,
    extra: Row = {},
  ) => {
    const rows = output.get(table) || [];
    rows.push({
      game_id: gameId,
      [keyName]: relatedId,
      ...extra,
      sync_run_id: runId,
      last_synced_at: new Date().toISOString(),
    });
    output.set(table, rows);
  };

  for (const raw of rawRows) {
    const gameId = relationId(raw.id);
    if (!gameId) continue;
    for (const id of relationIds(raw.platforms)) {
      push("igdb_game_platforms", "platform_id", gameId, id);
    }
    for (const id of relationIds(raw.genres)) {
      push("igdb_game_genres", "genre_id", gameId, id);
    }
    for (const id of relationIds(raw.themes)) {
      push("igdb_game_themes", "theme_id", gameId, id);
    }
    for (const id of relationIds(raw.game_modes)) {
      push("igdb_game_game_modes", "game_mode_id", gameId, id);
    }
    for (const id of relationIds(raw.collections)) {
      push("igdb_game_collections", "collection_id", gameId, id);
    }
    const franchiseIds = new Set([
      ...relationIds(raw.franchises),
      ...relationIds(raw.franchise),
    ]);
    for (const id of franchiseIds) {
      push("igdb_game_franchises", "franchise_id", gameId, id);
    }

    // Game/company roles are not managed from the games payload. The
    // involved_companies endpoint is authoritative for those rows, and a plain
    // fields * game payload contains only involved-company object IDs.
  }

  for (const [table, rows] of output) {
    const key = table === "igdb_game_platforms"
      ? "platform_id"
      : table === "igdb_game_genres"
      ? "genre_id"
      : table === "igdb_game_franchises"
      ? "franchise_id"
      : table === "igdb_game_collections"
      ? "collection_id"
      : table === "igdb_game_themes"
      ? "theme_id"
      : table === "igdb_game_game_modes"
      ? "game_mode_id"
      : "company_id";
    const deduped = new Map<string, Row>();
    for (const row of rows) deduped.set(`${row.game_id}:${row[key]}`, row);
    output.set(table, Array.from(deduped.values()));
  }
  return output;
}

function reverseRelationRows(
  endpoint: IgdbEndpoint,
  rawRows: Row[],
  runId: string,
): Map<string, Row[]> {
  const output = new Map<string, Row[]>();
  const now = new Date().toISOString();
  if (endpoint === "characters") {
    const rows: Row[] = [];
    for (const raw of rawRows) {
      const characterId = relationId(raw.id);
      if (!characterId) continue;
      for (const gameId of relationIds(raw.games)) {
        rows.push({
          game_id: gameId,
          character_id: characterId,
          sync_run_id: runId,
          last_synced_at: now,
        });
      }
    }
    if (rows.length) output.set("igdb_game_characters", rows);
  }
  // Company roles are intentionally not derived from company.developed or
  // company.published. involved_companies carries the complete role payload.
  return output;
}

export class IgdbClient {
  private token: { accessToken: string; expiresAt: number } | null = null;
  private queue: Promise<void> = Promise.resolve();
  private lastRequestAt = 0;

  constructor(
    private readonly config: Pick<
      IgdbConfig,
      "clientId" | "clientSecret" | "apiBaseUrl" | "tokenUrl"
    >,
    private readonly fetcher: FetchLike = (url, init) => fetch(url, init),
    private readonly sleep: SleepLike = defaultSleep,
    private readonly now: NowLike = () => Date.now(),
    private readonly random: () => number = () => Math.random(),
  ) {}

  private async serialized<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(() => undefined, () => undefined);
    return await run;
  }

  private async pace(): Promise<void> {
    const elapsed = this.now() - this.lastRequestAt;
    const waitMs = RATE_LIMIT_INTERVAL_MS - elapsed;
    if (this.lastRequestAt > 0 && waitMs > 0) await this.sleep(waitMs);
    this.lastRequestAt = this.now();
  }

  private async readLimitedJson(response: Response): Promise<unknown> {
    const contentLength = Number(response.headers.get("Content-Length") || 0);
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      throw new IgdbApiError("response_too_large", response.status);
    }
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > MAX_RESPONSE_BYTES) {
      throw new IgdbApiError("response_too_large", response.status);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new IgdbApiError("invalid_json_response", response.status);
    }
  }

  private retryDelayMs(response: Response | null, attempt: number): number {
    const retryAfter = response?.headers.get("Retry-After");
    if (retryAfter) {
      const seconds = Number(retryAfter);
      if (Number.isFinite(seconds) && seconds >= 0) {
        return Math.min(30_000, Math.ceil(seconds * 1000));
      }
    }
    const exponential = Math.min(5_000, 500 * 2 ** attempt);
    return exponential + Math.floor(this.random() * 250);
  }

  private async fetchWithRetries(
    url: string,
    init: RequestInit,
  ): Promise<Response> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
      let response: Response | null = null;
      try {
        await this.pace();
        response = await this.fetcher(url, init);
      } catch (error) {
        lastError = error;
        if (attempt < MAX_RETRIES) {
          await this.sleep(this.retryDelayMs(null, attempt));
          continue;
        }
        throw new IgdbApiError("network_request_failed");
      }

      if (response.status !== 429 && response.status < 500) return response;
      if (attempt >= MAX_RETRIES) return response;
      await this.sleep(this.retryDelayMs(response, attempt));
      lastError = null;
    }
    if (lastError) throw new IgdbApiError("network_request_failed");
    throw new IgdbApiError("request_retry_exhausted");
  }

  private async accessToken(forceRefresh = false): Promise<string> {
    if (
      !forceRefresh && this.token && this.token.expiresAt > this.now() + 1000
    ) {
      return this.token.accessToken;
    }
    if (!this.config.clientId || !this.config.clientSecret) {
      throw new IgdbApiError("igdb_not_configured");
    }

    const body = new URLSearchParams({
      client_id: this.config.clientId,
      client_secret: this.config.clientSecret,
      grant_type: "client_credentials",
    });
    const response = await this.fetchWithRetries(this.config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Accept": "application/json",
      },
      body: body.toString(),
    });
    if (!response.ok) {
      throw new IgdbApiError("twitch_oauth_failed", response.status);
    }
    const data = await this.readLimitedJson(response) as Row;
    const token = cleanString(data.access_token);
    const expiresIn = numberValue(data.expires_in);
    if (!token || expiresIn === null || expiresIn <= 0) {
      throw new IgdbApiError("twitch_oauth_invalid_response");
    }
    this.token = {
      accessToken: token,
      expiresAt: this.now() +
        Math.max(1000, expiresIn * 1000 - TOKEN_EXPIRY_MARGIN_MS),
    };
    return token;
  }

  private authHeaders(token: string): Record<string, string> {
    return {
      "Client-ID": this.config.clientId,
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
    };
  }

  async postApicalypse(endpoint: IgdbEndpoint, query: string): Promise<Row[]> {
    return await this.serialized(async () => {
      for (let authAttempt = 0; authAttempt < 2; authAttempt += 1) {
        const token = await this.accessToken(authAttempt === 1);
        const response = await this.fetchWithRetries(
          `${this.config.apiBaseUrl}/${endpoint}`,
          {
            method: "POST",
            headers: {
              ...this.authHeaders(token),
              "Content-Type": "text/plain;charset=UTF-8",
            },
            body: query,
          },
        );
        if (response.status === 401 && authAttempt === 0) continue;
        if (!response.ok) {
          throw new IgdbApiError(
            `igdb_http_${response.status}`,
            response.status,
          );
        }
        return validateRawRows(
          await this.readLimitedJson(response),
          MAX_BATCH_SIZE,
        );
      }
      throw new IgdbApiError("igdb_http_401", 401);
    });
  }

  async getDataDumps(): Promise<Row[]> {
    return await this.serialized(async () => {
      const token = await this.accessToken();
      const response = await this.fetchWithRetries(
        `${this.config.apiBaseUrl}/dumps`,
        {
          method: "GET",
          headers: this.authHeaders(token),
        },
      );
      if (!response.ok) {
        throw new IgdbApiError(`igdb_http_${response.status}`, response.status);
      }
      const data = await this.readLimitedJson(response);
      if (!Array.isArray(data)) {
        throw new IgdbApiError("igdb_response_not_array", response.status);
      }
      return data.filter((row): row is Row =>
        typeof row === "object" && row !== null && !Array.isArray(row)
      );
    });
  }
}

export function buildIncrementalQuery(
  endpoint: IgdbEndpoint,
  cursor: Row | null,
  limit: number,
): string {
  const config = ENDPOINT_CONFIG[endpoint];
  const statements = ["fields *;"];
  const cursorValue = integerValue(cursor?.[config.cursorField]);
  if (cursorValue !== null && cursorValue > 0) {
    if (config.cursorField === "updated_at") {
      statements.push(`where updated_at >= ${cursorValue};`);
    } else {
      statements.push(`where id > ${cursorValue};`);
    }
  }
  statements.push(`sort ${config.cursorField} asc;`);
  statements.push(
    `limit ${boundedInteger(limit, DEFAULT_BATCH_SIZE, 1, MAX_BATCH_SIZE)};`,
  );
  return statements.join(" ");
}

function unixDayOffset(nowSeconds: number, days: number): number {
  return nowSeconds + days * 86_400;
}

export function buildEditorialPriorityQueries(
  nowSeconds: number,
  limit: number,
): { key: string; label: string; query: string }[] {
  const boundedLimit = boundedInteger(limit, 25, 1, 100);
  const ranges = [5, 10, 15, 20, 25, 30, 35, 40].map((years) => {
    const center = nowSeconds - years * 365.25 * 86_400;
    const start = Math.floor(center - 3 * 86_400);
    const end = Math.floor(center + 3 * 86_400);
    return `(first_release_date >= ${start} & first_release_date <= ${end})`;
  }).join(" | ");

  return [
    {
      key: "upcoming_releases",
      label: "Upcoming releases in the next 180 days",
      query:
        `fields *; where first_release_date >= ${nowSeconds} & first_release_date <= ${
          unixDayOffset(nowSeconds, 180)
        }; sort first_release_date asc; limit ${boundedLimit};`,
    },
    {
      key: "recent_releases",
      label: "Releases from the last 90 days",
      query:
        `fields *; where first_release_date < ${nowSeconds} & first_release_date >= ${
          unixDayOffset(nowSeconds, -90)
        }; sort first_release_date desc; limit ${boundedLimit};`,
    },
    {
      key: "notable_popular_rated",
      label: "Notable popular and highly rated games",
      query:
        `fields *; where rating_count >= 50 & rating >= 75; sort rating_count desc; limit ${boundedLimit};`,
    },
    {
      key: "indieish_hidden_gems",
      label: "Hidden-gem heuristic; IGDB has no authoritative indie flag",
      query:
        `fields *; where rating_count >= 10 & rating_count <= 200 & rating >= 80; sort rating desc; limit ${boundedLimit};`,
    },
    {
      key: "retro_anniversary_candidates",
      label: "Retro games near five-year anniversary boundaries",
      query:
        `fields *; where (${ranges}) & rating_count >= 5; sort rating_count desc; limit ${boundedLimit};`,
    },
  ];
}

function escapeSearchTerm(term: string): string {
  return term.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\\/g, "\\\\").replace(
    /"/g,
    '\\"',
  ).slice(0, 100).trim();
}

function publicGameRow(row: Row): Row {
  return {
    igdb_id: row.igdb_id,
    slug: row.slug,
    name: row.name,
    summary: row.summary,
    first_release_at: row.first_release_at,
    rating: row.rating,
    rating_count: row.rating_count,
    total_rating: row.total_rating,
    total_rating_count: row.total_rating_count,
    popularity: row.popularity,
    url: row.url,
    last_synced_at: row.last_synced_at,
  };
}

function sanitizeMessage(
  error: unknown,
  deps: Pick<IgdbDeps, "clientId" | "clientSecret">,
): { code: string; message: string; status: number } {
  const errorObject = error as Partial<IgdbApiError> | null;
  const code = typeof errorObject?.code === "string"
    ? errorObject.code
    : "internal_error";
  const status =
    typeof errorObject?.status === "number" && errorObject.status >= 400
      ? errorObject.status
      : 500;
  let message = typeof errorObject?.message === "string"
    ? errorObject.message
    : "IGDB synchronization failed";
  if (deps.clientSecret) {
    message = message.split(deps.clientSecret).join("[redacted]");
  }
  if (deps.clientId) message = message.split(deps.clientId).join("[redacted]");
  message = message.replace(
    /Bearer\s+[A-Za-z0-9._~+/=-]+/gi,
    "Bearer [redacted]",
  );
  return { code, message: message.slice(0, 300), status };
}

async function recordEvent(store: IgdbStore, row: Row): Promise<void> {
  try {
    await store.insertSyncEvent({
      event_type: "sync.event",
      severity: "info",
      message: "IGDB sync event",
      metadata: {},
      ...row,
    });
  } catch {
    console.error("[igdb-sync] event insert failed");
  }
}

async function finishRun(
  store: IgdbStore,
  runId: string,
  patch: Row,
): Promise<void> {
  await store.updateSyncRun(runId, {
    ...patch,
    finished_at: new Date().toISOString(),
  });
}

async function createRun(
  store: IgdbStore,
  action: string,
  endpoint: string | null,
  cursorBefore: Row,
  metadata: Row,
): Promise<Row> {
  const row = await store.insertSyncRun({
    action,
    endpoint,
    status: "running",
    triggered_by: "edge_function",
    cursor_before: cursorBefore,
    cursor_after: cursorBefore,
    rows_fetched: 0,
    rows_upserted: 0,
    batches_completed: 0,
    metadata,
    started_at: new Date().toISOString(),
  });
  if (!cleanString(row.id)) throw new IgdbApiError("sync_run_insert_failed");
  return row;
}

function cursorFromRows(
  endpoint: IgdbEndpoint,
  rows: Row[],
  previous: Row,
): Row {
  const config = ENDPOINT_CONFIG[endpoint];
  const field = config.cursorField;
  let cursorValue = integerValue(previous[field]) || 0;
  let maxId = integerValue(previous.id) || 0;
  for (const row of rows) {
    const id = relationId(row.id) || 0;
    maxId = Math.max(maxId, id);
    if (field === "id") cursorValue = Math.max(cursorValue, id);
    else {
      const updated = integerValue(row.updated_at);
      if (updated !== null) {
        cursorValue = Math.max(cursorValue, Math.floor(updated));
      }
    }
  }
  return {
    ...previous,
    [field]: cursorValue || null,
    id: maxId || null,
    advanced_at: new Date().toISOString(),
  };
}

async function upsertEndpointBatch(
  store: IgdbStore,
  endpoint: IgdbEndpoint,
  rawRows: Row[],
  runId: string,
): Promise<{ upserted: number; invalid: number }> {
  const config = ENDPOINT_CONFIG[endpoint];
  const { rows, invalid } = await normalizeEndpointRows(
    endpoint,
    rawRows,
    runId,
  );
  await upsertInChunks(store, config.table, rows, "igdb_id");

  if (endpoint === "games") {
    const gameIds = rows.map((row) => integerValue(row.igdb_id)).filter((
      id,
    ): id is number => id !== null);
    const relationTables = [
      "igdb_game_platforms",
      "igdb_game_genres",
      "igdb_game_franchises",
      "igdb_game_collections",
      "igdb_game_themes",
      "igdb_game_game_modes",
    ];
    for (const table of relationTables) {
      await store.deleteRowsIn(table, "game_id", gameIds);
    }
    const relationMap = relationRowsFromGames(rawRows, runId);
    for (const [table, rowsToInsert] of relationMap) {
      const key = table === "igdb_game_platforms"
        ? "platform_id"
        : table === "igdb_game_genres"
        ? "genre_id"
        : table === "igdb_game_franchises"
        ? "franchise_id"
        : table === "igdb_game_collections"
        ? "collection_id"
        : table === "igdb_game_companies"
        ? "company_id"
        : table === "igdb_game_themes"
        ? "theme_id"
        : "game_mode_id";
      await upsertInChunks(store, table, rowsToInsert, `game_id,${key}`);
    }
  }

  if (endpoint === "characters") {
    const entityIds = rows.map((row) => integerValue(row.igdb_id)).filter((
      id,
    ): id is number => id !== null);
    const reverseMap = reverseRelationRows(endpoint, rawRows, runId);
    await store.deleteRowsIn("igdb_game_characters", "character_id", entityIds);
    await upsertInChunks(
      store,
      "igdb_game_characters",
      reverseMap.get("igdb_game_characters") || [],
      "game_id,character_id",
    );
  }

  if (endpoint === "involved_companies") {
    const relations = rows
      .map((row) => ({
        game_id: integerValue(row.game_id),
        company_id: integerValue(row.company_id),
        involved_company_id: integerValue(row.igdb_id),
        developer: row.developer,
        publisher: row.publisher,
        porting: row.porting,
        supporting: row.supporting,
        sync_run_id: runId,
        last_synced_at: new Date().toISOString(),
      }))
      .filter((row) =>
        row.game_id !== null && row.company_id !== null
      ) as Row[];
    await upsertInChunks(
      store,
      "igdb_game_companies",
      relations,
      "game_id,company_id",
    );
  }

  return { upserted: rows.length, invalid };
}

class SyncFailure extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

async function captureSafely(
  deps: IgdbDeps,
  error: unknown,
  context: Row,
): Promise<void> {
  if (!deps.captureError) return;
  try {
    await deps.captureError(error, context);
  } catch {
    console.error("[igdb-sync] error capture failed");
  }
}

async function syncEndpoint(
  deps: IgdbDeps,
  client: IgdbClient,
  input: Row,
): Promise<Row> {
  const endpoint = input.endpoint;
  if (!isEndpoint(endpoint)) {
    throw new SyncFailure("invalid_endpoint");
  }
  const full = input.mode === "full";
  const batchSize = boundedInteger(
    input.batch_size ?? deps.batchSize,
    DEFAULT_BATCH_SIZE,
    1,
    MAX_BATCH_SIZE,
  );
  const maxPages = boundedInteger(
    input.max_pages ?? deps.maxPages,
    DEFAULT_MAX_PAGES,
    1,
    MAX_PAGES,
  );
  const priorState = await deps.store.getEndpointState(endpoint);
  const cursorBefore = full
    ? {}
    : ((priorState?.cursor as Row | undefined) || {});
  const run = await createRun(
    deps.store,
    "sync-endpoint",
    endpoint,
    cursorBefore,
    { full, batch_size: batchSize, max_pages: maxPages },
  );
  const runId = cleanString(run.id) || "";
  const claimed = await deps.store.claimSyncLease(
    runId,
    endpoint,
    SYNC_LEASE_TTL_SECONDS,
  );
  if (!claimed) {
    await finishRun(deps.store, runId, {
      status: "skipped",
      error_code: "sync_already_running",
      error_message: "Another IGDB sync lease is active",
    });
    throw new SyncFailure("sync_already_running");
  }

  let cursor = { ...cursorBefore };
  let rowsFetched = 0;
  let rowsUpserted = 0;
  let invalidRows = 0;
  let batches = 0;
  try {
    for (let page = 0; page < maxPages; page += 1) {
      const query = buildIncrementalQuery(endpoint, cursor, batchSize);
      const rawRows = await client.postApicalypse(endpoint, query);
      rowsFetched += rawRows.length;
      if (rawRows.length === 0) break;

      const result = await upsertEndpointBatch(
        deps.store,
        endpoint,
        rawRows,
        runId,
      );
      rowsUpserted += result.upserted;
      invalidRows += result.invalid;
      batches += 1;
      cursor = cursorFromRows(endpoint, rawRows, cursor);

      await deps.store.upsertEndpointState({
        endpoint,
        status: "running",
        cursor,
        last_run_id: runId,
        last_synced_at: new Date().toISOString(),
        total_rows_upserted:
          (integerValue(priorState?.total_rows_upserted) || 0) + rowsUpserted,
        metadata: { checkpoint: true, batches_completed: batches },
      });

      if (rawRows.length < batchSize) break;
    }

    const status = invalidRows > 0 ? "partial" : "succeeded";
    await finishRun(deps.store, runId, {
      status,
      cursor_after: cursor,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      batches_completed: batches,
      error_code: invalidRows > 0 ? "invalid_rows_skipped" : null,
      error_message: invalidRows > 0
        ? `${invalidRows} invalid rows skipped`
        : null,
    });
    await deps.store.upsertEndpointState({
      endpoint,
      status: invalidRows > 0 ? "degraded" : "healthy",
      cursor,
      last_run_id: runId,
      last_successful_run_id: runId,
      last_synced_at: new Date().toISOString(),
      last_error_code: invalidRows > 0 ? "invalid_rows_skipped" : null,
      last_error_message: invalidRows > 0
        ? `${invalidRows} invalid rows skipped`
        : null,
      consecutive_failures: 0,
      total_rows_upserted:
        (integerValue(priorState?.total_rows_upserted) || 0) + rowsUpserted,
      metadata: { full, batch_size: batchSize, max_pages: maxPages },
    });
    await deps.store.insertEndpointHistory({
      endpoint,
      run_id: runId,
      status,
      cursor_before: cursorBefore,
      cursor_after: cursor,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      error_code: invalidRows > 0 ? "invalid_rows_skipped" : null,
      error_message: invalidRows > 0
        ? `${invalidRows} invalid rows skipped`
        : null,
      started_at: run.started_at || new Date().toISOString(),
      finished_at: new Date().toISOString(),
    });
    await recordEvent(deps.store, {
      run_id: runId,
      endpoint,
      event_type: "sync.endpoint.completed",
      severity: invalidRows > 0 ? "warning" : "info",
      message: "Endpoint synchronization completed",
      metadata: {
        rows_fetched: rowsFetched,
        rows_upserted: rowsUpserted,
        invalid_rows: invalidRows,
        batches_completed: batches,
      },
    });
    return {
      endpoint,
      status,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      invalid_rows: invalidRows,
      batches_completed: batches,
      cursor_before: cursorBefore,
      cursor_after: cursor,
    };
  } catch (error) {
    const info = sanitizeMessage(error, deps);
    await finishRun(deps.store, runId, {
      status: "failed",
      cursor_after: cursor,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      batches_completed: batches,
      error_code: info.code,
      error_message: info.message,
    }).catch(() => undefined);
    await deps.store.upsertEndpointState({
      endpoint,
      status: "degraded",
      cursor,
      last_run_id: runId,
      last_error_code: info.code,
      last_error_message: info.message,
      consecutive_failures:
        (integerValue(priorState?.consecutive_failures) || 0) + 1,
      total_rows_upserted:
        (integerValue(priorState?.total_rows_upserted) || 0) + rowsUpserted,
      metadata: { full, batch_size: batchSize, max_pages: maxPages },
    }).catch(() => undefined);
    await deps.store.insertEndpointHistory({
      endpoint,
      run_id: runId,
      status: "failed",
      cursor_before: cursorBefore,
      cursor_after: cursor,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      error_code: info.code,
      error_message: info.message,
      started_at: run.started_at || new Date().toISOString(),
      finished_at: new Date().toISOString(),
    }).catch(() => undefined);
    await recordEvent(deps.store, {
      run_id: runId,
      endpoint,
      event_type: "sync.endpoint.failed",
      severity: "error",
      message: "Endpoint synchronization failed",
      metadata: {
        code: info.code,
        rows_fetched: rowsFetched,
        rows_upserted: rowsUpserted,
        batches_completed: batches,
      },
    });
    await captureSafely(deps, error, {
      function: "igdb-sync",
      endpoint,
      action: "sync-endpoint",
      run_id: runId,
    });
    throw error;
  } finally {
    await deps.store.releaseSyncLease(runId).catch(() => undefined);
  }
}

const GAME_HYDRATION_ENDPOINTS = [
  "covers",
  "screenshots",
  "artworks",
  "release_dates",
] as const satisfies readonly IgdbEndpoint[];

/**
 * Hydrate media and release rows for the exact games selected by search or
 * priority sync. These are bounded relationship queries; they do not advance
 * the global incremental endpoint cursors.
 */
async function hydrateGameMetadata(
  deps: IgdbDeps,
  client: IgdbClient,
  rawGames: Row[],
  runId: string,
): Promise<{ hydrated: Row[]; failures: Row[] }> {
  const gameIds = Array.from(
    new Set(
      rawGames.map((row) => integerValue(row.id)).filter((id): id is number =>
        id !== null && id > 0
      ),
    ),
  ).slice(0, 100);
  if (gameIds.length === 0) return { hydrated: [], failures: [] };

  const hydrated: Row[] = [];
  const failures: Row[] = [];
  for (const endpoint of GAME_HYDRATION_ENDPOINTS) {
    try {
      const query = `where game = (${gameIds.join(",")}); fields *; limit 500;`;
      const rows = await client.postApicalypse(endpoint, query);
      const result = await upsertEndpointBatch(deps.store, endpoint, rows, runId);
      hydrated.push({
        endpoint,
        rows_fetched: rows.length,
        rows_upserted: result.upserted,
        invalid_rows: result.invalid,
      });
    } catch (error) {
      const info = sanitizeMessage(error, deps);
      failures.push({ endpoint, code: info.code });
      await recordEvent(deps.store, {
        run_id: runId,
        endpoint,
        event_type: "sync.game_hydration.failed",
        severity: "warning",
        message: "Targeted game metadata hydration failed",
        metadata: { code: info.code, game_count: gameIds.length },
      });
    }
  }
  return { hydrated, failures };
}

async function searchGames(
  deps: IgdbDeps,
  client: IgdbClient,
  input: Row,
): Promise<Row> {
  const queryText = escapeSearchTerm(
    typeof input.query === "string" ? input.query : "",
  );
  if (!queryText) throw new SyncFailure("query_required");
  const limit = boundedInteger(input.limit, 10, 1, 25);
  const run = await createRun(deps.store, "search", "games", {}, {
    result_limit: limit,
  });
  const runId = cleanString(run.id) || "";
  const claimed = await deps.store.claimSyncLease(
    runId,
    "games",
    SYNC_LEASE_TTL_SECONDS,
  );
  if (!claimed) {
    await finishRun(deps.store, runId, {
      status: "skipped",
      error_code: "sync_already_running",
      error_message: "Another IGDB sync lease is active",
    });
    throw new SyncFailure("sync_already_running");
  }
  try {
    const query = `search "${queryText}"; fields *; limit ${limit};`;
    const rawRows = await client.postApicalypse("games", query);
    const result = await upsertEndpointBatch(
      deps.store,
      "games",
      rawRows,
      runId,
    );
    const hydration = await hydrateGameMetadata(deps, client, rawRows, runId);
    const { rows } = await normalizeEndpointRows("games", rawRows, runId);
    await finishRun(deps.store, runId, {
      status: "succeeded",
      rows_fetched: rawRows.length,
      rows_upserted: result.upserted,
      batches_completed: rawRows.length ? 1 : 0,
    });
    await recordEvent(deps.store, {
      run_id: runId,
      endpoint: "games",
      event_type: "sync.search.completed",
      severity: "info",
      message: "Game search synchronized",
      metadata: {
        rows_fetched: rawRows.length,
        rows_upserted: result.upserted,
      },
    });
    return {
      query: queryText,
      count: rows.length,
      rows_upserted: result.upserted,
      hydration: hydration.hydrated,
      hydration_failures: hydration.failures,
      games: rows.slice(0, limit).map(publicGameRow),
    };
  } catch (error) {
    const info = sanitizeMessage(error, deps);
    await finishRun(deps.store, runId, {
      status: "failed",
      error_code: info.code,
      error_message: info.message,
    }).catch(() => undefined);
    await captureSafely(deps, error, {
      function: "igdb-sync",
      action: "search",
      run_id: runId,
    });
    throw error;
  } finally {
    await deps.store.releaseSyncLease(runId).catch(() => undefined);
  }
}

async function syncCatalog(
  deps: IgdbDeps,
  client: IgdbClient,
  input: Row,
): Promise<Row> {
  const requested = Array.isArray(input.endpoints) && input.endpoints.length
    ? input.endpoints
    : [...IGDB_ENDPOINTS];
  const endpoints: IgdbEndpoint[] = [];
  for (const value of requested) {
    if (!isEndpoint(value)) throw new SyncFailure("invalid_endpoint");
    if (!endpoints.includes(value)) endpoints.push(value);
  }
  if (!endpoints.length) throw new SyncFailure("invalid_endpoint");
  const mode = input.mode === "full" ? "full" : "incremental";
  const maxPages = boundedInteger(
    input.max_pages ?? deps.maxPages,
    mode === "full" ? 1 : DEFAULT_MAX_PAGES,
    1,
    MAX_PAGES,
  );
  const batchSize = boundedInteger(
    input.batch_size ?? deps.batchSize,
    DEFAULT_BATCH_SIZE,
    1,
    MAX_BATCH_SIZE,
  );

  const run = await createRun(deps.store, "sync-catalog", null, {}, {
    endpoints,
    mode,
    max_pages: maxPages,
    batch_size: batchSize,
  });
  const runId = cleanString(run.id) || "";
  const claimed = await deps.store.claimSyncLease(
    runId,
    null,
    SYNC_LEASE_TTL_SECONDS,
  );
  if (!claimed) {
    await finishRun(deps.store, runId, {
      status: "skipped",
      error_code: "sync_already_running",
      error_message: "Another IGDB sync lease is active",
    });
    throw new SyncFailure("sync_already_running");
  }

  // Child endpoint runs use the parent lease. Their normal run, state and
  // history records remain intact, but lease claim/release is delegated here.
  const leasedStore: IgdbStore = {
    insertSyncRun: (row) => deps.store.insertSyncRun(row),
    updateSyncRun: (childRunId, patch) =>
      deps.store.updateSyncRun(childRunId, patch),
    getEndpointState: (endpoint) => deps.store.getEndpointState(endpoint),
    upsertEndpointState: (row) => deps.store.upsertEndpointState(row),
    insertEndpointHistory: (row) => deps.store.insertEndpointHistory(row),
    insertSyncEvent: (row) => deps.store.insertSyncEvent(row),
    upsertRows: (table, rows, conflictTarget) =>
      deps.store.upsertRows(table, rows, conflictTarget),
    deleteRowsIn: (table, column, values) =>
      deps.store.deleteRowsIn(table, column, values),
    claimSyncLease: () => Promise.resolve(true),
    releaseSyncLease: () => Promise.resolve(),
  };
  const childDeps = { ...deps, store: leasedStore, maxPages, batchSize };
  const results: Row[] = [];
  const failures: Row[] = [];
  let rowsFetched = 0;
  let rowsUpserted = 0;

  try {
    for (const endpoint of endpoints) {
      try {
        const result = await syncEndpoint(childDeps, client, {
          endpoint,
          mode,
          max_pages: maxPages,
          batch_size: batchSize,
        });
        results.push(result);
        rowsFetched += integerValue(result.rows_fetched) || 0;
        rowsUpserted += integerValue(result.rows_upserted) || 0;
      } catch (error) {
        const info = sanitizeMessage(error, deps);
        failures.push({ endpoint, code: info.code });
        results.push({ endpoint, status: "failed", error_code: info.code });
        await recordEvent(deps.store, {
          run_id: runId,
          endpoint,
          event_type: "sync.catalog_endpoint.failed",
          severity: "error",
          message: "Catalog endpoint synchronization failed",
          metadata: { code: info.code },
        });
      }
    }

    const status = failures.length === 0
      ? "succeeded"
      : failures.length === endpoints.length
      ? "failed"
      : "partial";
    await finishRun(deps.store, runId, {
      status,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      batches_completed: endpoints.length - failures.length,
      error_code: failures.length ? "catalog_endpoint_failed" : null,
      error_message: failures.length
        ? `${failures.length} catalog endpoints failed`
        : null,
    });
    await recordEvent(deps.store, {
      run_id: runId,
      event_type: "sync.catalog.completed",
      severity: failures.length ? "warning" : "info",
      message: "Catalog synchronization completed",
      metadata: {
        endpoints: endpoints.length,
        failures: failures.length,
        rows_fetched: rowsFetched,
        rows_upserted: rowsUpserted,
      },
    });
    if (failures.length) {
      await captureSafely(deps, new Error("catalog_endpoint_failed"), {
        function: "igdb-sync",
        action: "sync-catalog",
        run_id: runId,
      });
    }
    return {
      status,
      endpoints: results,
      failures,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
    };
  } finally {
    await deps.store.releaseSyncLease(runId).catch(() => undefined);
  }
}

async function syncEditorialPriority(
  deps: IgdbDeps,
  client: IgdbClient,
  input: Row,
): Promise<Row> {
  const limit = boundedInteger(input.limit, 25, 1, 100);
  const nowSeconds = Math.floor((deps.now ? deps.now() : Date.now()) / 1000);
  const queries = buildEditorialPriorityQueries(nowSeconds, limit);
  const selectedKeys = Array.isArray(input.query_keys)
    ? new Set(
      input.query_keys.filter((key): key is string => typeof key === "string"),
    )
    : null;
  const activeQueries = selectedKeys
    ? queries.filter((query) => selectedKeys.has(query.key))
    : queries;
  if (!activeQueries.length) throw new SyncFailure("invalid_priority_query");

  const run = await createRun(
    deps.store,
    "sync-editorial-priority",
    "games",
    {},
    { limit, query_keys: activeQueries.map((query) => query.key) },
  );
  const runId = cleanString(run.id) || "";
  const priorState = await deps.store.getEndpointState("games").catch(() => null);
  const claimed = await deps.store.claimSyncLease(
    runId,
    "games",
    SYNC_LEASE_TTL_SECONDS,
  );
  if (!claimed) {
    await finishRun(deps.store, runId, {
      status: "skipped",
      error_code: "sync_already_running",
      error_message: "Another IGDB sync lease is active",
    });
    throw new SyncFailure("sync_already_running");
  }

  let rowsFetched = 0;
  let rowsUpserted = 0;
  const results: Row[] = [];
  const failures: Row[] = [];
  try {
    for (const priorityQuery of activeQueries) {
      try {
        const rawRows = await client.postApicalypse(
          "games",
          priorityQuery.query,
        );
        const result = await upsertEndpointBatch(
          deps.store,
          "games",
          rawRows,
          runId,
        );
        rowsFetched += rawRows.length;
        rowsUpserted += result.upserted;
        results.push({
          key: priorityQuery.key,
          rows_fetched: rawRows.length,
          rows_upserted: result.upserted,
          invalid_rows: result.invalid,
          raw_rows: rawRows,
        });
      } catch (error) {
        const info = sanitizeMessage(error, deps);
        failures.push({ key: priorityQuery.key, code: info.code });
        results.push({
          key: priorityQuery.key,
          rows_fetched: 0,
          rows_upserted: 0,
          error_code: info.code,
        });
      }
    }

    const hydration = await hydrateGameMetadata(
      deps,
      client,
      results.flatMap((result) => Array.isArray(result.raw_rows) ? result.raw_rows as Row[] : []),
      runId,
    );
    for (const failure of hydration.failures) {
      failures.push({ key: `hydrate_${failure.endpoint}`, code: failure.code });
    }

    const status = failures.length === 0
      ? "succeeded"
      : failures.length === activeQueries.length + hydration.failures.length
      ? "failed"
      : "partial";
    await finishRun(deps.store, runId, {
      status,
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      batches_completed: activeQueries.length - failures.length,
      error_code: failures.length ? "priority_query_failed" : null,
      error_message: failures.length
        ? `${failures.length} priority queries failed`
        : null,
    });
    await deps.store.upsertEndpointState({
      endpoint: "games",
      status: failures.length ? "degraded" : "healthy",
      cursor: ((priorState?.cursor as Row | undefined) || {}),
      last_run_id: runId,
      last_successful_run_id: failures.length === activeQueries.length
        ? priorState?.last_successful_run_id || null
        : runId,
      last_synced_at: new Date().toISOString(),
      last_error_code: failures.length ? "priority_query_failed" : null,
      last_error_message: failures.length
        ? `${failures.length} priority queries failed`
        : null,
      consecutive_failures: failures.length
        ? (integerValue(priorState?.consecutive_failures) || 0) + 1
        : 0,
      total_rows_upserted:
        (integerValue(priorState?.total_rows_upserted) || 0) + rowsUpserted,
      metadata: {
        priority_sync: true,
        limit,
        query_keys: activeQueries.map((query) => query.key),
      },
    }).catch(() => undefined);
    await deps.store.insertEndpointHistory({
      endpoint: "games",
      run_id: runId,
      status,
      cursor_before: {},
      cursor_after: {},
      rows_fetched: rowsFetched,
      rows_upserted: rowsUpserted,
      error_code: failures.length ? "priority_query_failed" : null,
      error_message: failures.length
        ? `${failures.length} priority queries failed`
        : null,
      started_at: run.started_at || new Date().toISOString(),
      finished_at: new Date().toISOString(),
    }).catch(() => undefined);
    await recordEvent(deps.store, {
      run_id: runId,
      endpoint: "games",
      event_type: "sync.editorial_priority.completed",
      severity: failures.length ? "warning" : "info",
      message: "Editorial priority game synchronization completed",
      metadata: {
        rows_fetched: rowsFetched,
        rows_upserted: rowsUpserted,
        failures: failures.length,
      },
    });
    if (failures.length) {
      await captureSafely(deps, new Error("priority_query_failed"), {
        function: "igdb-sync",
        action: "sync-editorial-priority",
        run_id: runId,
      });
    }
    const hydrationRowsFetched = hydration.hydrated.reduce(
      (sum, row) => sum + (integerValue(row.rows_fetched) || 0),
      0,
    );
    const hydrationRowsUpserted = hydration.hydrated.reduce(
      (sum, row) => sum + (integerValue(row.rows_upserted) || 0),
      0,
    );
    return {
      status,
      rows_fetched: rowsFetched + hydrationRowsFetched,
      rows_upserted: rowsUpserted + hydrationRowsUpserted,
      game_rows_fetched: rowsFetched,
      game_rows_upserted: rowsUpserted,
      queries: results.map(({ raw_rows: _rawRows, ...result }) => result),
      hydration: hydration.hydrated,
      failures,
    };
  } finally {
    await deps.store.releaseSyncLease(runId).catch(() => undefined);
  }
}

async function dataDumpsStatus(
  deps: IgdbDeps,
  client: IgdbClient,
): Promise<Row> {
  if (!deps.dataDumpsEnabled) {
    return {
      enabled: false,
      code: "feature_disabled",
      status: "feature_disabled",
      message:
        "IGDB data dumps are disabled. Formal access is required before /dumps can be called.",
    };
  }
  const rows = await client.getDataDumps();
  return {
    enabled: true,
    status: "available",
    dumps: rows.map((row) => ({
      endpoint: cleanString(row.endpoint),
      file_name: cleanString(row.file_name),
      updated_at: integerValue(row.updated_at),
    })).filter((row) => row.endpoint),
  };
}

async function parseBody(req: Request): Promise<Row> {
  if (req.method === "GET") return { action: "health" };
  const contentLength = Number(req.headers.get("Content-Length") || 0);
  if (
    Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BODY_BYTES
  ) {
    throw new SyncFailure("request_too_large");
  }
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > MAX_REQUEST_BODY_BYTES) {
    throw new SyncFailure("request_too_large");
  }
  if (!text.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new SyncFailure("invalid_json");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new SyncFailure("invalid_json");
  }
  return parsed as Row;
}

function authorized(req: Request, deps: IgdbDeps): boolean {
  const cron = req.headers.get("x-cron-secret");
  const service = req.headers.get("x-editorial-service-secret");
  return Boolean(
    (deps.cronSecret && secretsEqual(cron, deps.cronSecret)) ||
      (deps.serviceSecret && secretsEqual(service, deps.serviceSecret)),
  );
}

function methodAllowed(req: Request, action: string): boolean {
  if (req.method === "GET") return action === "health";
  return req.method === "POST";
}

export async function handleIgdbSyncRequest(
  req: Request,
  deps: IgdbDeps,
): Promise<Response> {
  let body: Row = {};
  try {
    body = await parseBody(req);
  } catch (error) {
    const code = error instanceof SyncFailure ? error.code : "invalid_json";
    const status = code === "request_too_large" ? 413 : 400;
    return json(
      { ok: false, error: { code, message: "Invalid request body" } },
      status,
    );
  }

  const action = cleanString(body.action) || "health";
  if (!methodAllowed(req, action)) {
    return json({
      ok: false,
      error: { code: "method_not_allowed", message: "Method not allowed" },
    }, 405);
  }
  if (!deps.cronSecret && !deps.serviceSecret) {
    return json({
      ok: false,
      error: {
        code: "not_configured",
        message: "Sync authorization is not configured",
      },
    }, 503);
  }
  if (!authorized(req, deps)) {
    return json({
      ok: false,
      error: { code: "unauthorized", message: "Forbidden" },
    }, 403);
  }

  const client = new IgdbClient(
    {
      clientId: deps.clientId,
      clientSecret: deps.clientSecret,
      apiBaseUrl: deps.apiBaseUrl || DEFAULT_API_BASE_URL,
      tokenUrl: deps.tokenUrl || DEFAULT_TOKEN_URL,
    },
    deps.fetcher || ((url, init) => fetch(url, init)),
    deps.sleep || defaultSleep,
    deps.now || (() => Date.now()),
    deps.random || (() => Math.random()),
  );

  try {
    if (action === "health") {
      return json({
        ok: true,
        data: {
          status: "ok",
          igdb_configured: Boolean(deps.clientId && deps.clientSecret),
          data_dumps_enabled: deps.dataDumpsEnabled,
          supported_endpoints: IGDB_ENDPOINTS,
          rate_limit: {
            max_requests_per_second: 4,
            max_concurrent_outbound: 1,
          },
          timestamp: new Date(deps.now ? deps.now() : Date.now()).toISOString(),
        },
      });
    }

    if (!deps.clientId || !deps.clientSecret) {
      return json({
        ok: false,
        error: {
          code: "not_configured",
          message: "IGDB credentials are not configured",
        },
      }, 503);
    }

    if (action === "search") {
      return json({ ok: true, data: await searchGames(deps, client, body) });
    }
    if (action === "sync-endpoint") {
      return json({ ok: true, data: await syncEndpoint(deps, client, body) });
    }
    if (action === "sync-catalog") {
      return json({ ok: true, data: await syncCatalog(deps, client, body) });
    }
    if (action === "sync-editorial-priority") {
      return json({
        ok: true,
        data: await syncEditorialPriority(deps, client, body),
      });
    }
    if (action === "sync-catalog") {
      return json({ ok: true, data: await syncCatalog(deps, client, body) });
    }
    if (action === "data-dumps-status") {
      return json({ ok: true, data: await dataDumpsStatus(deps, client) });
    }

    return json({
      ok: false,
      error: { code: "unknown_action", message: "Unknown action" },
    }, 400);
  } catch (error) {
    if (error instanceof SyncFailure) {
      const status = error.code === "sync_already_running" ? 409 : 400;
      return json({
        ok: false,
        error: {
          code: error.code,
          message: "Synchronization request rejected",
        },
      }, status);
    }
    const info = sanitizeMessage(error, deps);
    await captureSafely(deps, error, { function: "igdb-sync", action });
    return json({
      ok: false,
      error: { code: info.code, message: info.message },
    }, info.status >= 400 && info.status < 600 ? info.status : 500);
  }
}
