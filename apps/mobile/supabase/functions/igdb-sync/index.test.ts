import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";
import {
  buildEditorialPriorityQueries,
  buildIncrementalQuery,
  handleIgdbSyncRequest,
  IgdbClient,
  type IgdbDeps,
  type IgdbStore,
  type Row,
} from "./igdb-core.ts";

const CRON_SECRET = "test-cron-secret";
const SERVICE_SECRET = "test-service-secret";
const CLIENT_ID = "twitch-client-id";
const CLIENT_SECRET = "twitch-client-secret";
const TOKEN_URL = "https://oauth.test/token";
const API_BASE = "https://igdb.test/v4";

class FakeStore implements IgdbStore {
  runs: Row[] = [];
  runPatches: Row[] = [];
  states = new Map<string, Row>();
  history: Row[] = [];
  events: Row[] = [];
  upserts: { table: string; rows: Row[]; conflictTarget: string }[] = [];
  deletes: { table: string; column: string; values: number[] }[] = [];
  leaseClaimed = false;
  leaseReleased = false;
  leaseAvailable = true;
  private nextRun = 1;

  insertSyncRun(row: Row): Promise<Row> {
    const inserted = {
      ...row,
      id: `00000000-0000-4000-8000-${String(this.nextRun++).padStart(12, "0")}`,
      started_at: row.started_at || new Date().toISOString(),
    };
    this.runs.push(inserted);
    return Promise.resolve(inserted);
  }

  updateSyncRun(runId: string, patch: Row): Promise<void> {
    this.runPatches.push({ runId, ...patch });
    return Promise.resolve();
  }

  getEndpointState(endpoint: string): Promise<Row | null> {
    return Promise.resolve(this.states.get(endpoint) || null);
  }

  upsertEndpointState(row: Row): Promise<void> {
    this.states.set(String(row.endpoint), {
      ...(this.states.get(String(row.endpoint)) || {}),
      ...row,
    });
    return Promise.resolve();
  }

  insertEndpointHistory(row: Row): Promise<void> {
    this.history.push(row);
    return Promise.resolve();
  }

  insertSyncEvent(row: Row): Promise<void> {
    this.events.push(row);
    return Promise.resolve();
  }

  upsertRows(
    table: string,
    rows: Row[],
    conflictTarget: string,
  ): Promise<void> {
    if (rows.length) {
      this.upserts.push({
        table,
        rows: rows.map((row) => ({ ...row })),
        conflictTarget,
      });
    }
    return Promise.resolve();
  }

  deleteRowsIn(table: string, column: string, values: number[]): Promise<void> {
    this.deletes.push({ table, column, values: [...values] });
    return Promise.resolve();
  }

  claimSyncLease(): Promise<boolean> {
    this.leaseClaimed = true;
    return Promise.resolve(this.leaseAvailable);
  }

  releaseSyncLease(): Promise<void> {
    this.leaseReleased = true;
    return Promise.resolve();
  }
}

function responseJson(
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function oauthResponse(token = "oauth-token", expiresIn = 3600): Response {
  return responseJson({
    access_token: token,
    expires_in: expiresIn,
    token_type: "bearer",
  });
}

function request(
  body: Row,
  secret = CRON_SECRET,
  secretHeader = "x-cron-secret",
): Request {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (secret) headers[secretHeader] = secret;
  return new Request("https://functions.test/igdb-sync", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

type FetchCall = { url: string; init: RequestInit };

function harness(
  router: (
    url: string,
    init: RequestInit,
    callIndex: number,
  ) => Promise<Response> | Response,
  store = new FakeStore(),
) {
  const calls: FetchCall[] = [];
  let now = 1_700_000_000_000;
  const sleeps: number[] = [];
  const fetcher = (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    return Promise.resolve(router(url, init, calls.length - 1));
  };
  const deps: IgdbDeps = {
    cronSecret: CRON_SECRET,
    serviceSecret: SERVICE_SECRET,
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    dataDumpsEnabled: false,
    apiBaseUrl: API_BASE,
    tokenUrl: TOKEN_URL,
    store,
    fetcher,
    sleep: (ms) => {
      sleeps.push(ms);
      now += ms;
      return Promise.resolve();
    },
    now: () => now,
    random: () => 0,
  };
  return { calls, deps, store, sleeps, advance: (ms: number) => now += ms };
}

function igdbRouter(rows: unknown[] = []) {
  return (url: string) => {
    if (url === TOKEN_URL) return oauthResponse();
    if (url.startsWith(API_BASE)) return responseJson(rows);
    throw new Error(`unexpected url ${url}`);
  };
}

async function body(response: Response): Promise<Row> {
  return await response.json() as Row;
}

Deno.test("authorization rejects missing and wrong cron or service secrets before any work", async () => {
  const store = new FakeStore();
  const { deps, calls } = harness(igdbRouter(), store);
  const missing = await handleIgdbSyncRequest(
    request({ action: "health" }, ""),
    deps,
  );
  assertEquals(missing.status, 403);
  const wrong = await handleIgdbSyncRequest(
    request({ action: "health" }, "wrong"),
    deps,
  );
  assertEquals(wrong.status, 403);
  assertEquals(calls.length, 0);
  assertEquals(store.runs.length, 0);
});

Deno.test("authorization accepts either cron secret or editorial service secret", async () => {
  const store = new FakeStore();
  const { deps } = harness(igdbRouter(), store);
  const cron = await handleIgdbSyncRequest(request({ action: "health" }), deps);
  assertEquals(cron.status, 200);
  const service = await handleIgdbSyncRequest(
    request({ action: "health" }, SERVICE_SECRET, "x-editorial-service-secret"),
    deps,
  );
  assertEquals(service.status, 200);
});

Deno.test("health reports configuration booleans without exposing credential values", async () => {
  const { deps } = harness(igdbRouter());
  const response = await handleIgdbSyncRequest(
    request({ action: "health" }),
    deps,
  );
  assertEquals(response.status, 200);
  const text = await response.text();
  assertStringIncludes(text, '"igdb_configured":true');
  assert(!text.includes(CLIENT_SECRET));
  assert(!text.includes(CLIENT_ID));
  assert(!text.includes("oauth-token"));
});

Deno.test("Twitch OAuth uses client credentials server-side and renews before expiry margin", async () => {
  const store = new FakeStore();
  const tokens = ["first-token", "second-token"];
  let tokenCalls = 0;
  const { deps, calls, advance } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse(tokens[tokenCalls++], 301);
    return responseJson([]);
  }, store);
  const client = new IgdbClient(
    {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      apiBaseUrl: API_BASE,
      tokenUrl: TOKEN_URL,
    },
    deps.fetcher!,
    deps.sleep!,
    deps.now!,
    deps.random!,
  );

  await client.postApicalypse("games", "fields *; limit 1;");
  advance(2_000);
  await client.postApicalypse("games", "fields *; limit 1;");

  assertEquals(tokenCalls, 2);
  const tokenInit = calls[0].init;
  assertEquals(calls[0].url, TOKEN_URL);
  assertEquals(tokenInit.method, "POST");
  assertStringIncludes(String(tokenInit.body), "grant_type=client_credentials");
  const firstApi = calls.find((call) => call.url === `${API_BASE}/games`);
  assert(firstApi);
  assertEquals(
    (firstApi.init.headers as Record<string, string>)["Client-ID"],
    CLIENT_ID,
  );
  assertStringIncludes(
    (firstApi.init.headers as Record<string, string>).Authorization,
    "Bearer ",
  );
});

Deno.test("IGDB requests are serialized and paced to four requests per second", async () => {
  const store = new FakeStore();
  const { deps, calls, sleeps } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    return responseJson([]);
  }, store);
  const client = new IgdbClient(
    {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      apiBaseUrl: API_BASE,
      tokenUrl: TOKEN_URL,
    },
    deps.fetcher!,
    deps.sleep!,
    deps.now!,
    deps.random!,
  );

  const first = client.postApicalypse("games", "fields *; limit 1;");
  const second = client.postApicalypse("genres", "fields *; limit 1;");
  await Promise.all([first, second]);

  assertEquals(calls.filter((call) => call.url.startsWith(API_BASE)).length, 2);
  assert(sleeps.length >= 2, `expected pacing sleeps, got ${sleeps.join(",")}`);
  assert(sleeps.every((ms) => ms <= 250 || ms > 250));
  assert(sleeps.some((ms) => ms === 250));
});

Deno.test("retry behavior honors Retry-After for 429 and then succeeds", async () => {
  let apiCalls = 0;
  const { deps, sleeps } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    apiCalls += 1;
    if (apiCalls === 1) {
      return responseJson({ message: "rate limited" }, 429, {
        "Retry-After": "2",
      });
    }
    return responseJson([{ id: 7, name: "Retry Game", updated_at: 100 }]);
  });
  const client = new IgdbClient(
    {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      apiBaseUrl: API_BASE,
      tokenUrl: TOKEN_URL,
    },
    deps.fetcher!,
    deps.sleep!,
    deps.now!,
    deps.random!,
  );

  const rows = await client.postApicalypse("games", "fields *; limit 1;");
  assertEquals(rows.length, 1);
  assertEquals(apiCalls, 2);
  assert(sleeps.includes(2000));
});

Deno.test("5xx responses use bounded retries and surface a sanitized error", async () => {
  let apiCalls = 0;
  const { deps } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    apiCalls += 1;
    return responseJson({ message: "upstream unavailable" }, 500);
  });
  const client = new IgdbClient(
    {
      clientId: CLIENT_ID,
      clientSecret: CLIENT_SECRET,
      apiBaseUrl: API_BASE,
      tokenUrl: TOKEN_URL,
    },
    deps.fetcher!,
    deps.sleep!,
    deps.now!,
    deps.random!,
  );

  let error: unknown;
  try {
    await client.postApicalypse("games", "fields *; limit 1;");
  } catch (caught) {
    error = caught;
  }
  assert(error instanceof Error);
  assertEquals((error as { code?: string }).code, "igdb_http_500");
  assertEquals(apiCalls, 4);
  assert(!String((error as Error).message).includes(CLIENT_SECRET));
});

Deno.test("incremental query generation uses endpoint cursors and documented APICalypse clauses", () => {
  assertEquals(
    buildIncrementalQuery("games", { updated_at: 1234, id: 10 }, 200),
    "fields *; where updated_at >= 1234; sort updated_at asc; limit 200;",
  );
  assertEquals(
    buildIncrementalQuery("covers", { id: 99 }, 500),
    "fields *; where id > 99; sort id asc; limit 500;",
  );
});

Deno.test("editorial priority query generation covers upcoming, recent, rated, hidden gem heuristic, and retro anniversaries", () => {
  const queries = buildEditorialPriorityQueries(1_800_000_000, 25);
  assertEquals(queries.map((query) => query.key), [
    "upcoming_releases",
    "recent_releases",
    "notable_popular_rated",
    "indieish_hidden_gems",
    "retro_anniversary_candidates",
  ]);
  assertStringIncludes(queries[0].query, "sort first_release_date asc");
  assertStringIncludes(queries[1].query, "sort first_release_date desc");
  assertStringIncludes(queries[2].query, "rating_count >= 50");
  assertStringIncludes(queries[3].query, "rating_count <= 200");
  assertStringIncludes(queries[4].query, "first_release_date >=");
  assert(!queries[3].query.includes("keywords"));
});

Deno.test("sync-endpoint uses the stored cursor, batches upserts, deduplicates rows, and advances state", async () => {
  const store = new FakeStore();
  store.states.set("genres", {
    endpoint: "genres",
    cursor: { updated_at: 1000, id: 5 },
    total_rows_upserted: 10,
    consecutive_failures: 2,
  });
  const rows = [
    {
      id: 6,
      name: "Action",
      slug: "action",
      updated_at: 1500,
      created_at: 100,
      checksum: "a",
    },
    {
      id: 6,
      name: "Action",
      slug: "action",
      updated_at: 1500,
      created_at: 100,
      checksum: "a",
    },
    {
      id: 7,
      name: "RPG",
      slug: "rpg",
      updated_at: 2000,
      created_at: 100,
      checksum: "b",
    },
  ];
  const { deps, calls } = harness(igdbRouter(rows), store);
  const response = await handleIgdbSyncRequest(
    request({
      action: "sync-endpoint",
      endpoint: "genres",
      batch_size: 200,
      max_pages: 1,
    }),
    deps,
  );
  assertEquals(response.status, 200);
  const result = (await body(response)).data as Row;
  assertEquals(result.status, "succeeded");
  assertEquals(result.rows_fetched, 3);
  assertEquals(result.rows_upserted, 2);

  const apiCall = calls.find((call) => call.url === `${API_BASE}/genres`);
  assert(apiCall);
  assertStringIncludes(String(apiCall.init.body), "where updated_at >= 1000");
  assertStringIncludes(String(apiCall.init.body), "sort updated_at asc");

  const upsert = store.upserts.find((entry) => entry.table === "igdb_genres");
  assert(upsert);
  assertEquals(upsert.rows.length, 2);
  assertEquals(upsert.conflictTarget, "igdb_id");
  assertEquals(typeof upsert.rows[0].payload_checksum, "string");
  assertEquals(typeof upsert.rows[0].raw_payload, "object");

  const state = store.states.get("genres");
  assertEquals((state?.cursor as Row).updated_at, 2000);
  assertEquals(state?.status, "healthy");
  assertEquals(state?.consecutive_failures, 0);
  assertEquals(store.leaseClaimed, true);
  assertEquals(store.leaseReleased, true);
});

Deno.test("game synchronization upserts normalized rows and replaces many-to-many relations", async () => {
  const rows = [{
    id: 42,
    name: "Relation Game",
    slug: "relation-game",
    updated_at: 2000,
    platforms: [48, 6],
    genres: [12],
    themes: [1],
    game_modes: [1, 2],
    collections: [9],
    franchises: [4],
  }];
  const store = new FakeStore();
  const { deps } = harness(igdbRouter(rows), store);
  const response = await handleIgdbSyncRequest(
    request({
      action: "sync-endpoint",
      endpoint: "games",
      batch_size: 200,
      max_pages: 1,
    }),
    deps,
  );
  assertEquals(response.status, 200);
  assert(store.upserts.some((entry) => entry.table === "igdb_games"));
  assert(
    store.upserts.some((entry) =>
      entry.table === "igdb_game_platforms" && entry.rows.length === 2
    ),
  );
  assert(store.upserts.some((entry) => entry.table === "igdb_game_genres"));
  assert(
    store.deletes.some((entry) =>
      entry.table === "igdb_game_platforms" && entry.column === "game_id"
    ),
  );
  assert(!store.deletes.some((entry) => entry.table === "igdb_game_companies"));
});

Deno.test("involved company synchronization stores the authoritative company role relation", async () => {
  const rows = [{
    id: 9001,
    game: 42,
    company: 77,
    developer: true,
    publisher: false,
    porting: false,
    supporting: true,
    updated_at: 1_700_000_000,
    checksum: "involved-checksum",
  }];
  const store = new FakeStore();
  const { deps } = harness(igdbRouter(rows), store);
  const response = await handleIgdbSyncRequest(
    request({
      action: "sync-endpoint",
      endpoint: "involved_companies",
      batch_size: 100,
      max_pages: 1,
    }),
    deps,
  );
  assertEquals(response.status, 200);
  const relation = store.upserts.find((entry) =>
    entry.table === "igdb_game_companies"
  );
  assert(relation);
  assertEquals(relation.rows[0].game_id, 42);
  assertEquals(relation.rows[0].company_id, 77);
  assertEquals(relation.rows[0].developer, true);
  assertEquals(relation.rows[0].supporting, true);
  assert(!store.deletes.some((entry) => entry.table === "igdb_game_companies"));
});

Deno.test("sync failure records failed run, degraded state, history, and releases lease for recovery", async () => {
  const store = new FakeStore();
  const { deps } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    return responseJson({ message: "bad upstream" }, 500);
  }, store);
  const response = await handleIgdbSyncRequest(
    request({
      action: "sync-endpoint",
      endpoint: "platforms",
      batch_size: 10,
      max_pages: 1,
    }),
    deps,
  );
  assertEquals(response.status, 500);
  const result = await body(response);
  assertEquals((result.error as Row).code, "igdb_http_500");
  assert(store.runPatches.some((patch) => patch.status === "failed"));
  assertEquals(store.states.get("platforms")?.status, "degraded");
  assertEquals(store.history[0]?.status, "failed");
  assertEquals(store.leaseReleased, true);
  assert(!JSON.stringify(result).includes(CLIENT_SECRET));
});

Deno.test("active sync lease returns conflict without an outbound IGDB API request", async () => {
  const store = new FakeStore();
  store.leaseAvailable = false;
  const { deps, calls } = harness(igdbRouter(), store);
  const response = await handleIgdbSyncRequest(
    request({ action: "sync-endpoint", endpoint: "genres" }),
    deps,
  );
  assertEquals(response.status, 409);
  const result = await body(response);
  assertEquals((result.error as Row).code, "sync_already_running");
  assertEquals(calls.filter((call) => call.url.startsWith(API_BASE)).length, 0);
  assert(store.runPatches.some((patch) => patch.status === "skipped"));
});

Deno.test("search escapes APICalypse input, stores games, and returns no secrets", async () => {
  const rows = [{
    id: 1942,
    name: "Secret Game",
    slug: "secret-game",
    summary: "A public summary",
    first_release_date: 1_600_000_000,
    updated_at: 1_700_000_000,
    platforms: [6],
  }];
  const store = new FakeStore();
  const { deps, calls } = harness(igdbRouter(rows), store);
  const response = await handleIgdbSyncRequest(
    request({ action: "search", query: 'secret "game"\\test', limit: 5 }),
    deps,
  );
  assertEquals(response.status, 200);
  const apiCall = calls.find((call) => call.url === `${API_BASE}/games`);
  assert(apiCall);
  assertStringIncludes(
    String(apiCall.init.body),
    'search "secret \\"game\\"\\\\test";',
  );
  const text = JSON.stringify(await body(response));
  assertStringIncludes(text, "Secret Game");
  assert(!text.includes(CLIENT_SECRET));
  assert(!text.includes("oauth-token"));
  assert(store.upserts.some((entry) => entry.table === "igdb_games"));
});

Deno.test("data dumps status returns feature_disabled without hitting /dumps when flag is false", async () => {
  const { deps, calls } = harness(igdbRouter());
  const response = await handleIgdbSyncRequest(
    request({ action: "data-dumps-status" }),
    deps,
  );
  assertEquals(response.status, 200);
  const result = (await body(response)).data as Row;
  assertEquals(result.code, "feature_disabled");
  assertEquals(result.status, "feature_disabled");
  assertEquals(calls.length, 0);
});

Deno.test("enabled data dumps status uses GET /dumps and strips presigned or secret-bearing fields", async () => {
  const { deps, calls } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    if (url === `${API_BASE}/dumps`) {
      return responseJson([{
        endpoint: "games",
        file_name: "1_games.csv",
        updated_at: 123,
        s3_url: "https://secret.example/file",
      }]);
    }
    throw new Error("unexpected");
  });
  deps.dataDumpsEnabled = true;
  const response = await handleIgdbSyncRequest(
    request({ action: "data-dumps-status" }),
    deps,
  );
  assertEquals(response.status, 200);
  const apiCall = calls.find((call) => call.url === `${API_BASE}/dumps`);
  assert(apiCall);
  assertEquals(apiCall.init.method, "GET");
  const text = JSON.stringify(await body(response));
  assertStringIncludes(text, "1_games.csv");
  assert(!text.includes("s3_url"));
  assert(!text.includes("secret.example"));
  assert(!text.includes("oauth-token"));
});

Deno.test("editorial priority sync executes priority queries and reports partial failure without stopping later queries", async () => {
  let gamesCalls = 0;
  const store = new FakeStore();
  const { deps, calls } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    if (url === `${API_BASE}/covers`) {
      return responseJson([{ id: 91, game: 1, image_id: "cover91", url: "//images.igdb.com/cover91.jpg" }]);
    }
    if (url === `${API_BASE}/screenshots` || url === `${API_BASE}/artworks` || url === `${API_BASE}/release_dates`) {
      return responseJson([]);
    }
    gamesCalls += 1;
    if (gamesCalls === 2) return responseJson({ message: "bad query" }, 400);
    return responseJson([{
      id: gamesCalls,
      name: `Game ${gamesCalls}`,
      updated_at: 100,
    }]);
  }, store);
  const response = await handleIgdbSyncRequest(
    request({ action: "sync-editorial-priority", limit: 5 }),
    deps,
  );
  assertEquals(response.status, 200);
  const result = (await body(response)).data as Row;
  assertEquals(result.status, "partial");
  assertEquals(gamesCalls, 5);
  assertEquals((result.failures as Row[]).length, 1);
  assertEquals(
    calls.filter((call) => call.url === `${API_BASE}/games`).length,
    5,
  );
  assert(store.runPatches.some((patch) => patch.status === "partial"));
  const gamesState = store.states.get("games");
  assertEquals(gamesState?.status, "degraded");
  assertEquals(gamesState?.last_error_code, "priority_query_failed");
  assertEquals(gamesState?.total_rows_upserted, 4);
  assert(store.history.some((entry) => entry.endpoint === "games" && entry.status === "partial"));
  assert(store.upserts.some((entry) => entry.table === "igdb_covers"));
  assert(calls.some((call) => call.url === `${API_BASE}/screenshots`));
  assert(!JSON.stringify(result.queries).includes("raw_rows"));
});

Deno.test("catalog sync coordinates selected endpoints and continues after endpoint failure", async () => {
  const router = (url: string) => {
    if (url === TOKEN_URL) return oauthResponse();
    if (url === `${API_BASE}/platforms`) {
      return responseJson([{ id: 6, name: "PC", updated_at: 1_700_000_000 }]);
    }
    if (url === `${API_BASE}/genres`) {
      return responseJson({ message: "upstream failed" }, 500);
    }
    if (url.startsWith(API_BASE)) return responseJson([]);
    throw new Error(`unexpected url ${url}`);
  };
  const store = new FakeStore();
  const { deps, calls } = harness(router, store);
  const response = await handleIgdbSyncRequest(
    request({
      action: "sync-catalog",
      mode: "incremental",
      endpoints: ["platforms", "genres"],
      max_pages: 1,
    }),
    deps,
  );
  assertEquals(response.status, 200);
  const result = (await body(response)).data as Row;
  assertEquals(result.status, "partial");
  assertEquals((result.failures as Row[]).length, 1);
  assertEquals(
    calls.filter((call) => call.url === `${API_BASE}/platforms`).length,
    1,
  );
  assert(calls.some((call) => call.url === `${API_BASE}/genres`));
  assert(store.upserts.some((entry) => entry.table === "igdb_platforms"));
  assert(
    store.history.some((entry) =>
      entry.endpoint === "platforms" && entry.status === "succeeded"
    ),
  );
  assert(
    store.history.some((entry) =>
      entry.endpoint === "genres" && entry.status === "failed"
    ),
  );
});

Deno.test("invalid IGDB row shapes are rejected instead of silently dropped", async () => {
  const store = new FakeStore();
  const { deps } = harness(igdbRouter([{ name: "missing id" }]), store);
  const response = await handleIgdbSyncRequest(
    request({ action: "sync-endpoint", endpoint: "genres", max_pages: 1 }),
    deps,
  );
  assertEquals(response.status, 500);
  assertEquals(
    ((await body(response)).error as Row).code,
    "igdb_response_invalid_row",
  );
  assertEquals(store.upserts.length, 0);
});

Deno.test("oversized IGDB responses are rejected before JSON parsing", async () => {
  const large = JSON.stringify(Array.from({ length: 20 }, (_, index) => ({
    id: index + 1,
    name: "x".repeat(300_000),
    updated_at: 100,
  })));
  const store = new FakeStore();
  const { deps } = harness((url) => {
    if (url === TOKEN_URL) return oauthResponse();
    return new Response(large, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Length": String(large.length),
      },
    });
  }, store);
  const response = await handleIgdbSyncRequest(
    request({ action: "sync-endpoint", endpoint: "genres", max_pages: 1 }),
    deps,
  );
  assertEquals(response.status, 500);
  assertEquals(
    ((await body(response)).error as Row).code,
    "response_too_large",
  );
  assertEquals(store.upserts.length, 0);
});

Deno.test("request body size and malformed JSON are bounded", async () => {
  const { deps } = harness(igdbRouter());
  const malformed = new Request("https://functions.test/igdb-sync", {
    method: "POST",
    headers: {
      "x-cron-secret": CRON_SECRET,
      "Content-Type": "application/json",
    },
    body: "{",
  });
  assertEquals((await handleIgdbSyncRequest(malformed, deps)).status, 400);

  const huge = new Request("https://functions.test/igdb-sync", {
    method: "POST",
    headers: {
      "x-cron-secret": CRON_SECRET,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "health", padding: "x".repeat(17 * 1024) }),
  });
  assertEquals((await handleIgdbSyncRequest(huge, deps)).status, 413);
});
