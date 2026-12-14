import assert from "node:assert/strict";
import test from "node:test";
import { forwardSignaling } from "./worker.mjs";

const env = { ALLOWED_ORIGINS: "https://dvntapp.live", FISHJAM_APP_ID: "app123" };
const path = "/api/v1/connect/app123/socket/peer/websocket";
const req = (p = path, h = {}) => new Request("https://rtc.dvntapp.live" + p,
  { headers: { Origin: "https://dvntapp.live", Upgrade: "websocket", ...h } });
const socket = (calls) => async (url, init) => { calls.push([String(url), init]); return { status: 101, webSocket: {} }; };

test("forwards the peer socket to fishjam.io unchanged", async () => {
  const calls = [];
  const res = await forwardSignaling(req(), env, socket(calls));
  assert.equal(res.status, 101);
  assert.equal(calls[0][0], "https://fishjam.io" + path);
  assert.equal(calls[0][1].headers.Origin, "https://dvntapp.live");
});

test("refuses other origins, other apps, query strings and plain HTTP", async () => {
  const calls = [];
  const up = socket(calls);
  assert.equal((await forwardSignaling(req(path, { Origin: "https://evil.test" }), env, up)).status, 403);
  assert.equal((await forwardSignaling(req("/api/v1/connect/other/socket/peer/websocket"), env, up)).status, 404);
  assert.equal((await forwardSignaling(req(path + "?x=1"), env, up)).status, 404);
  assert.equal((await forwardSignaling(req(path, { Upgrade: "" }), env, up)).status, 426);
  assert.equal(calls.length, 0);
});

test("maps upstream failures without leaking detail", async () => {
  assert.equal((await forwardSignaling(req(), env, async () => ({ status: 403 }))).status, 403);
  assert.equal((await forwardSignaling(req(), env, async () => { throw new Error("dns"); })).status, 502);
});

test("accepts the app's socket, which sends the ingress host as its origin", async () => {
  const calls = [];
  const res = await forwardSignaling(req(path, { Origin: "https://rtc.dvntapp.live" }), env, socket(calls));
  assert.equal(res.status, 101);
  assert.equal(calls[0][1].headers.Origin, "https://rtc.dvntapp.live");
  for (const origin of ["http://rtc.dvntapp.live", "https://rtc.dvntapp.live.evil.test", "https://evil.test"]) {
    assert.equal((await forwardSignaling(req(path, { Origin: origin }), env, socket(calls))).status, 403, origin);
  }
});

test("never carries a peer token in the URL, and never relays to another provider host", async () => {
  const calls = [];
  for (const p of [path + "?peer_token=leaked", path + "/../../other", "/api/v1/connect/app123/socket/peer/websocket/extra"]) {
    assert.equal((await forwardSignaling(req(p), env, socket(calls))).status, 404, p);
  }
  assert.equal(calls.length, 0);
  await forwardSignaling(new Request("https://rtc.dvntapp.live" + path,
    { headers: { Origin: "https://dvntapp.live", Upgrade: "websocket", Host: "evil.test" } }), env, socket(calls));
  assert.equal(new URL(calls[0][0]).host, "fishjam.io");
});
