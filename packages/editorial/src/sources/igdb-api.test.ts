import assert from "node:assert/strict";
import test from "node:test";
import { editorialAccounts } from "../accounts.ts";
import { IgdbAdapter } from "./adapters.ts";
import {
  buildIgdbQuery,
  IGDB_API_BASE_URL,
  IgdbApiClient,
  IgdbApiError,
  igdbDedupeHash,
  igdbEndpoints,
  IgdbQueryValidationError,
  TWITCH_OAUTH_TOKEN_URL,
  type IgdbEndpoint,
} from "./igdb-api.ts";
import { sourceRegistryById } from "./registry.ts";
import { fakeClock, fixtureFetch, jsonResponse, type RecordedRequest } from "./test/helpers.ts";
import type { AdapterRuntime } from "./types.ts";

const clientId = "test-client-id";
const clientSecret = "test-client-secret";

function clientFor(
  handler: (url: string, request: RecordedRequest, call: number) => Response | Promise<Response>,
  options: {
    env?: Record<string, string | undefined>;
    tokenExpiryMarginMs?: number;
    startIso?: string;
  } = {},
) {
  const clock = fakeClock(options.startIso);
  const { fetchImpl, requests } = fixtureFetch(handler);
  const client = new IgdbApiClient({
    clientId,
    clientSecret,
    fetch: fetchImpl,
    now: clock.now,
    sleep: clock.sleep,
    random: () => 0,
    env: options.env ?? {},
    tokenExpiryMarginMs: options.tokenExpiryMarginMs,
  });
  return { client, requests, clock };
}

function adapterRuntimeFor(
  handler: (url: string, request: RecordedRequest, call: number) => Response | Promise<Response>,
  env: Record<string, string | undefined>,
): { runtime: AdapterRuntime; requests: RecordedRequest[]; clock: ReturnType<typeof fakeClock> } {
  const clock = fakeClock();
  const { fetchImpl, requests } = fixtureFetch(handler);
  return {
    runtime: { fetch: fetchImpl, now: clock.now, sleep: clock.sleep, random: () => 0, env },
    requests,
    clock,
  };
}

function oauthToken(token = "token-one", expiresIn = 3600): Response {
  return jsonResponse({ access_token: token, token_type: "bearer", expires_in: expiresIn });
}

function apiHandler(payload: unknown) {
  return (url: string) => url === TWITCH_OAUTH_TOKEN_URL ? oauthToken() : jsonResponse(payload);
}

test("IGDB API client authenticates with Twitch form credentials, builds a safe query and returns cache hashes", async () => {
  const game = {
    id: 1942,
    name: "Example Game",
    slug: "example-game",
    summary: "A game summary",
    first_release_date: 1_700_000_000,
    url: "https://www.igdb.com/games/example-game",
  };
  const { client, requests } = clientFor(apiHandler([game]));
  const result = await client.games({
    search: "Halo \"bad\"; \\ drop\nnext",
    fields: ["name", "cover.*"],
    where: "rating >= 80",
    sort: "rating desc",
    limit: 10,
    ids: [2, 1],
  });

  assert.equal(requests[0]?.url, TWITCH_OAUTH_TOKEN_URL);
  assert.equal(requests[0]?.method, "POST");
  assert.equal(requests[0]?.url.includes(clientSecret), false);
  assert.equal(requests[0]?.url.includes(clientId), false);
  assert.equal(requests[1]?.url, `${IGDB_API_BASE_URL}/games`);
  assert.equal(requests[1]?.method, "POST");
  assert.equal(requests[1]?.headers["client-id"], clientId);
  assert.equal(requests[1]?.headers.authorization, "Bearer token-one");
  assert.equal(
    requests[1]?.body,
    "search \"Halo \\\"bad\\\" \\\\ drop next\"; fields name,cover.*; where (id = (1,2)) & (rating >= 80); sort rating desc; limit 10;\n",
  );
  assert.equal(result.data[0]?.name, "Example Game");
  assert.equal(result.cache.queryHash, result.hashes.queryHash);
  assert.equal(result.cache.rawHash, result.hashes.rawHash);
  assert.match(result.hashes.normalizedQueryHash, /^[a-f0-9]{64}$/);
  assert.equal(result.cache.backendKey.includes("editorial-source-cache/igdb/games/"), true);
});

test("IGDB OAuth tokens are reused and renewed with an expiry margin", async () => {
  let tokenCalls = 0;
  const { client, requests, clock } = clientFor((url) => {
    if (url === TWITCH_OAUTH_TOKEN_URL) {
      tokenCalls += 1;
      return oauthToken(tokenCalls === 1 ? "token-one" : "token-two", 1);
    }
    return jsonResponse([]);
  }, { tokenExpiryMarginMs: 100 });

  await client.games();
  await client.games();
  assert.equal(tokenCalls, 1, "token remains valid inside the margin-adjusted lifetime");
  clock.advance(1_000);
  await client.games();
  assert.equal(tokenCalls, 2, "expired token is renewed");
  const authHeaders = requests.filter((request) => request.url.includes("/games")).map((request) => request.headers.authorization);
  assert.deepEqual(authHeaders, ["Bearer token-one", "Bearer token-one", "Bearer token-two"]);
});

test("IGDB client enforces four requests per second with the injected clock", async () => {
  const { client, clock } = clientFor(apiHandler([]));
  const started = clock.current();
  await client.games({ ids: [1] });
  await client.games({ ids: [2] });
  await client.games({ ids: [3] });
  await client.games({ ids: [4] });
  assert.equal(clock.current() - started >= 1_000, true, "the fifth rate-limited request waits for the one second window");
  assert.equal(client.rateLimitState().inFlight, 0);
});

test("IGDB client retries 429 and 5xx responses with bounded injected backoff", async () => {
  let gameCalls = 0;
  let screenshotCalls = 0;
  const { client, clock } = clientFor((url) => {
    if (url === TWITCH_OAUTH_TOKEN_URL) return oauthToken();
    if (url.endsWith("/games")) {
      gameCalls += 1;
      return gameCalls === 1
        ? jsonResponse({ message: "slow down" }, { status: 429, headers: { "retry-after": "1" } })
        : jsonResponse([]);
    }
    screenshotCalls += 1;
    return screenshotCalls === 1 ? jsonResponse({ message: "upstream" }, { status: 503 }) : jsonResponse([]);
  });
  const started = clock.current();
  await client.games();
  await client.screenshots();
  assert.equal(gameCalls, 2);
  assert.equal(screenshotCalls, 2);
  assert.equal(clock.current() - started >= 1_250, true);
});

test("IGDB response validation fails closed without leaking credentials or tokens", async () => {
  const { client } = clientFor(apiHandler([{ id: 10 }]));
  const error = await client.games().catch((caught: unknown) => caught);
  assert.ok(error instanceof IgdbApiError);
  assert.match(error.message, /response failed validation/);
  assert.equal(error.message.includes(clientSecret), false);
  assert.equal(error.message.includes(clientId), false);
  assert.equal(error.message.includes("token-one"), false);
});

test("IGDB OAuth failure errors do not expose client credentials or response bodies", async () => {
  const { client } = clientFor(() => jsonResponse({ error: `bad secret ${clientSecret}` }, { status: 401 }));
  const error = await client.games().catch((caught: unknown) => caught);
  assert.ok(error instanceof IgdbApiError);
  assert.equal(error.status, 401);
  assert.equal(error.message.includes(clientSecret), false);
  assert.equal(error.message.includes(clientId), false);
  assert.equal(error.message.includes("bad secret"), false);
});

test("IGDB query construction escapes search text and rejects unsafe clauses", () => {
  const built = buildIgdbQuery({
    search: "Halo \"bad\"; \\ drop\nnext",
    fields: ["name", "cover.*"],
    where: ["rating >= 80", "first_release_date > 100"],
    sort: "rating desc",
    limit: 20,
    offset: 5,
    exclude: ["checksum"],
    ids: [3, 1, 3],
  });
  assert.equal(
    built.body,
    "search \"Halo \\\"bad\\\" \\\\ drop next\"; fields name,cover.*; exclude checksum; where (id = (1,3)) & (rating >= 80) & (first_release_date > 100); sort rating desc; limit 20; offset 5;\n",
  );
  assert.throws(() => buildIgdbQuery({ where: "id = 1; fields *" }), IgdbQueryValidationError);
  assert.throws(() => buildIgdbQuery({ fields: ["name;drop"] }), IgdbQueryValidationError);
  assert.throws(() => buildIgdbQuery({ sort: "rating desc; limit 500" }), IgdbQueryValidationError);
  assert.throws(() => buildIgdbQuery({ limit: 501 }), IgdbQueryValidationError);
  assert.throws(() => buildIgdbQuery({ ids: [0] }), IgdbQueryValidationError);
});

test("IGDB client covers every required v4 endpoint with official endpoint paths", async () => {
  const { client, requests } = clientFor(apiHandler([]));
  const invocations: Record<IgdbEndpoint, () => Promise<unknown>> = {
    games: () => client.games(),
    covers: () => client.covers(),
    screenshots: () => client.screenshots(),
    artworks: () => client.artworks(),
    platforms: () => client.platforms(),
    genres: () => client.genres(),
    franchises: () => client.franchises(),
    collections: () => client.collections(),
    characters: () => client.characters(),
    companies: () => client.companies(),
    release_dates: () => client.releaseDates(),
    game_videos: () => client.gameVideos(),
    themes: () => client.themes(),
    game_modes: () => client.gameModes(),
    external_games: () => client.externalGames(),
    websites: () => client.websites(),
    search: () => client.search(),
  };
  for (const endpoint of igdbEndpoints) await invocations[endpoint]();
  const apiPaths = requests.filter((request) => request.url.startsWith(IGDB_API_BASE_URL)).map((request) => request.url.replace(`${IGDB_API_BASE_URL}/`, ""));
  assert.deepEqual(apiPaths, [...igdbEndpoints]);
  assert.equal(requests.filter((request) => request.url === TWITCH_OAUTH_TOKEN_URL).length, 1);
  assert.equal(requests[1]?.body, "fields *;\n");
});

test("IGDB data dumps return a clear disabled result unless the flag is exactly true", async () => {
  for (const flag of [undefined, "false", "TRUE", "1"]) {
    const { client, requests } = clientFor(apiHandler([]), { env: { IGDB_DATA_DUMPS_ENABLED: flag } });
    const result = await client.listDataDumps();
    assert.equal(result.enabled, false);
    assert.equal(result.status, "feature-disabled");
    assert.match(result.reason, /exactly true/);
    assert.equal(requests.length, 0, "disabled data dumps never call Twitch or IGDB");
  }
});

test("IGDB data dumps use the official GET endpoints only when explicitly enabled", async () => {
  const details = {
    s3_url: "https://example.invalid/signed-download",
    endpoint: "games",
    file_name: "123_games.csv",
    size_bytes: 123,
    updated_at: 123,
    schema_version: "v1",
    schema: { id: "LONG", name: "STRING" },
  };
  const { client, requests } = clientFor((url) => {
    if (url === TWITCH_OAUTH_TOKEN_URL) return oauthToken();
    if (url.endsWith("/dumps")) return jsonResponse([{ endpoint: "games", file_name: "123_games.csv", updated_at: 123 }]);
    return jsonResponse(details);
  }, { env: { IGDB_DATA_DUMPS_ENABLED: "true" } });

  const list = await client.listDataDumps();
  if (!list.enabled) assert.fail("list should be enabled");
  assert.equal(list.data[0]?.endpoint, "games");
  const dump = await client.getDataDump("games");
  if (!dump.enabled) assert.fail("dump should be enabled");
  assert.equal(dump.data.file_name, "123_games.csv");
  const dumpRequests = requests.filter((request) => request.url.includes("/dumps"));
  assert.deepEqual(dumpRequests.map((request) => request.url), [`${IGDB_API_BASE_URL}/dumps`, `${IGDB_API_BASE_URL}/dumps/games`]);
  assert.deepEqual(dumpRequests.map((request) => request.method), ["GET", "GET"]);
});

test("IGDB dedupe hashes are stable for equivalent normalized queries", () => {
  const first = igdbDedupeHash({ endpoint: "games", query: { ids: [2, 1], fields: ["name"], limit: 2 }, rows: [{ id: 1 }] });
  const second = igdbDedupeHash({ endpoint: "games", query: { ids: [1, 2], fields: ["name"], limit: 2 }, rows: [{ id: 1 }] });
  const changed = igdbDedupeHash({ endpoint: "games", query: { ids: [1, 2], fields: ["name"], limit: 2 }, rows: [{ id: 2 }] });
  assert.equal(first, second);
  assert.notEqual(first, changed);
});

test("IGDB registry and Multiverse language say production-authorized without finalizing partnership", () => {
  const definition = sourceRegistryById.get("igdb");
  assert.ok(definition);
  assert.equal(definition.dateChecked, "2026-11-30");
  assert.equal(definition.attribution, "Game data provided by IGDB. View on IGDB.com.");
  assert.match(definition.sourceNote, /production integration is authorized/);
  assert.match(definition.sourceNote, /not finalized/);
  assert.equal(definition.approvalEnvVar, "IGDB_COMMERCIAL_APPROVED");
  const multiverse = editorialAccounts.find((account) => account.handle === "@dvntmultiverse");
  assert.ok(multiverse);
  assert.equal(multiverse.hardRules.some((rule) => rule.includes("production integration is authorized")), true);
  assert.equal(multiverse.hardRules.some((rule) => rule.includes("data dumps remain disabled")), true);
});

test("IgdbAdapter emits rich metadata, accessible attribution and no credentials in results", async () => {
  const game = {
    id: 42,
    name: "Zelda Example",
    slug: "zelda-example",
    summary: "A concise game summary",
    storyline: "A longer storyline",
    first_release_date: 1_700_000_000,
    url: "https://www.igdb.com/games/zelda-example",
    rating: 91.2,
    cover: { id: 100, image_id: "cover-image" },
    screenshots: [{ id: 101, image_id: "screen-one" }],
    artworks: [],
    videos: [{ id: 102, name: "Trailer" }],
    platforms: [{ id: 1, name: "Switch" }],
    genres: [{ id: 2, name: "Adventure" }],
    game_modes: [{ id: 3, name: "Single player" }],
    themes: [{ id: 4, name: "Fantasy" }],
    franchises: [{ id: 5, name: "Zelda" }],
    collections: [{ id: 6, name: "Nintendo classics" }],
    involved_companies: [{ id: 7, company: { id: 8, name: "Nintendo" } }],
  };
  const env = {
    TWITCH_CLIENT_ID: clientId,
    TWITCH_CLIENT_SECRET: clientSecret,
    IGDB_COMMERCIAL_APPROVED: "true",
    IGDB_DATA_DUMPS_ENABLED: "false",
  };
  const { runtime, requests } = adapterRuntimeFor(apiHandler([game]), env);
  const result = await new IgdbAdapter(runtime).fetchItems({ query: "Zelda \"quoted\";", limit: 1 }, { now: "2026-11-30T12:00:00Z" });

  assert.equal(requests.length, 2);
  assert.equal(requests[0]?.url, TWITCH_OAUTH_TOKEN_URL);
  assert.equal(requests[1]?.url, `${IGDB_API_BASE_URL}/games`);
  assert.equal(requests[1]?.body?.startsWith("search \"Zelda \\\"quoted\\\"\";"), true);
  assert.equal(result.items.length, 1);
  const item = result.items[0]!;
  assert.equal(item.title, "Zelda Example");
  assert.equal(item.body?.includes("Platforms: Switch"), true);
  assert.equal(item.body?.includes("Genres: Adventure"), true);
  assert.equal(item.body?.includes("Companies: Nintendo"), true);
  assert.equal(item.body?.includes("Rights note:"), true);
  assert.equal(item.attribution.text.startsWith("Game data provided by IGDB. View on IGDB.com."), true);
  assert.equal(item.igdbGame?.igdbId, 42);
  assert.equal(item.igdbGame?.platforms.includes("Switch"), true);
  assert.equal(item.igdbGame?.attributionRequired, true);
  assert.equal(item.igdbGame?.rights.partnershipStatus, "waitlisted-not-final");
  assert.equal(item.usageConstraints.includes("production-integration-authorized-by-written-correspondence-2026-11-30"), true);
  assert.equal(item.usageConstraints.includes("commercial-partnership-not-finalized"), true);
  assert.equal(item.usageConstraints.includes("data-dumps-disabled-until-formal-partner-access"), true);
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes(clientSecret), false);
  assert.equal(serialized.includes("token-one"), false);
});
