import { test } from "node:test";
import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { admitPrivateGroup, privateGroupConfig, redeemPrivateSeat } from "./access.ts";
import { testSeats } from "./contract.ts";

const now = 123_456_789;
const origin = "http://127.0.0.1:3060";
const code = (i: number) => String(i + 1).repeat(43);
const token = (i: number) => "synthetic-token-seat-" + (i + 1);
const sample = () => ({
  fishjamId: "fixture-not-an-account",
  origin,
  expiresAt: now + 5 * 60_000,
  seats: testSeats.map((seat, i) => ({
    seat, peerId: "peer-" + i, peerToken: token(i),
    inviteDigest: createHash("sha256").update(code(i)).digest("hex"),
  })),
});
const env = (c = sample()) => ({ NODE_ENV: "development", DVNT_PRIVATE_LYNK_GROUP_TEST: JSON.stringify(c) });
const request = (body: string, opts: { url?: string; origin?: string; type?: string; fetchSite?: string } = {}) =>
  new Request((opts.url ?? origin) + "/admit", { method: "POST", body,
    headers: { Origin: opts.origin ?? origin, "Content-Type": opts.type ?? "application/json", "Sec-Fetch-Site": opts.fetchSite ?? "same-origin" } });

test("test route is closed with missing config and on any production environment", async () => {
  assert.equal(privateGroupConfig({}, now), null);
  assert.equal(privateGroupConfig({ ...env(), VERCEL_ENV: "production" }, now), null);
  assert.equal(privateGroupConfig({ ...env(), NODE_ENV: "production" }, now), null);
  assert.equal((await admitPrivateGroup(request(JSON.stringify({ code: code(0) })), { ...env(), VERCEL_ENV: "production" }, now)).status, 404);
});

test("hosted preview pins admission to its deployment hostname, not an alternate alias", async () => {
  const host = "preview-example.vercel.app";
  const preview = { ...env(), NODE_ENV: "production", VERCEL_ENV: "preview", VERCEL_URL: host };
  assert.equal(privateGroupConfig(preview, now)?.origin, "https://" + host);
  assert.equal(privateGroupConfig({ ...preview, VERCEL_URL: "" }, now), null);
  assert.equal(privateGroupConfig({ ...preview, VERCEL_URL: host + "/path" }, now), null);
  assert.equal((await admitPrivateGroup(request(JSON.stringify({ code: code(0) })), preview, now)).status, 404);
  assert.equal((await admitPrivateGroup(request(JSON.stringify({ code: code(0) }), { origin: "https://" + host, url: "https://" + host }), preview, now)).status, 200);
});

test("only three distinct publisher seats and a bounded expiration are accepted", () => {
  const invalid = [
    { ...sample(), fishjamId: 123 },
    { ...sample(), origin: "https://example.org" },
    { ...sample(), expiresAt: now },
    { ...sample(), expiresAt: now + 30 * 60_000 + 1 },
    { ...sample(), seats: sample().seats.slice(0, 2) },
    { ...sample(), seats: sample().seats.map(({ seat, ...x }) => ({ seat, ...x, peerId: "one-peer" })) },
    { ...sample(), seats: sample().seats.map(({ seat, ...x }) => ({ seat, ...x, peerToken: token(0) })) },
    { ...sample(), seats: sample().seats.map((x) => ({ ...x, inviteDigest: "1".repeat(64) })) },
  ];
  for (const config of invalid) assert.equal(privateGroupConfig({ ...env(), DVNT_PRIVATE_LYNK_GROUP_TEST: JSON.stringify(config) }, now), null);
});

test("each invite provides only its peer token and the stable shared roster", async () => {
  const config = privateGroupConfig(env(), now)!;
  for (const [i, seat] of testSeats.entries()) {
    const result = redeemPrivateSeat(config, code(i))!;
    assert.equal(result.seat, seat);
    assert.equal(result.peerToken, token(i));
    assert.deepEqual(result.peers, sample().seats.map(({ seat, peerId }) => ({ seat, peerId })));
    assert.ok(!JSON.stringify(result).includes(token((i + 1) % testSeats.length)));
  }
  const response = await admitPrivateGroup(request(JSON.stringify({ code: code(0) })), env(), now);
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control")!, /no-store/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.equal(response.headers.get("x-robots-tag"), "noindex, nofollow");
});

test("wrong origin, missing invite, invalid body and unexpected fields do not leak data", async () => {
  const valid = JSON.stringify({ code: code(0) });
  const rejected = [
    request(valid, { origin: "https://unrelated.example" }),
    request(valid, { url: "https://unrelated.example" }),
    request(valid, { fetchSite: "cross-site" }),
    request(valid, { type: "text/plain" }),
    request(JSON.stringify({ code: "wrong" })),
    request(JSON.stringify({ code: "a".repeat(600) })),
    request(JSON.stringify({ code: code(0), role: "host" })),
    request("not JSON"),
    request(JSON.stringify({ code: "9".repeat(43) })),
    new Request(origin + "/admit"),
  ];
  for (const input of rejected) {
    const response = await admitPrivateGroup(input, env(), now);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "Test invite unavailable" });
  }
});
