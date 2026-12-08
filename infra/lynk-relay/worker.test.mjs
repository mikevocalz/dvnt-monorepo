import assert from "node:assert/strict";
import { test } from "node:test";
import { forwardRelay } from "./worker.mjs";

const env = { FISHJAM_PROJECT_ID: "project-demo", ALLOWED_ORIGINS: "https://dvntapp.live, https://www.dvntapp.live" };
const upgrades = { Origin: "https://dvntapp.live", Upgrade: "websocket", "Sec-WebSocket-Protocol": "qmux-01, qmux-00" };
const request = (path = "/moq?jwt=header.payload.signature", headers = {}) =>
  new Request("https://relay.example.test" + path, { headers: { ...upgrades, ...headers } });
const splice = { status: 101, webSocket: {} };

test("the two site origins can connect only to the configured project, with exact protocol offers and no other credentials", async () => {
  for (const Origin of ["https://dvntapp.live", "https://www.dvntapp.live"]) {
    const res = await forwardRelay(request(undefined, { Origin, Cookie: "private", Authorization: "Bearer private" }), env, (target, job) => {
      assert.equal(target.href, "https://relay.fishjam.io/project-demo?jwt=header.payload.signature");
      assert.deepEqual(job.headers, { ...upgrades, Origin });
      assert.equal(job.redirect, "manual");
      assert.equal(job.signal.aborted, false);
      return splice;
    });
    assert.equal(res, splice);
  }
});

test("foreign origins, incorrect routes, malformed grants and mixed parameters never leave the ingress", async () => {
  const noFetch = () => assert.fail("Unexpected upstream request");
  for (const [req, status] of [
    [request(undefined, { Origin: "https://dvntapp.live.example.test" }), 403],
    [request(undefined, { Origin: "null" }), 403],
    [request("/other?jwt=a.b.c"), 404],
    [request("/moq?jwt=a.b.c&jwt=x.y.z"), 400],
    [request("/moq?jwt=a.b.c&target=https://example.test"), 400],
    [request("/moq?jwt=invalid"), 400],
    [request(undefined, { Upgrade: "none" }), 426],
    [request(undefined, { "Sec-WebSocket-Protocol": "webtransport" }), 400],
  ]) assert.equal((await forwardRelay(req, env, noFetch)).status, status);
  assert.equal((await forwardRelay(request(), { ...env, FISHJAM_PROJECT_ID: "escape/path" }, noFetch)).status, 503);
});

test("preserve denied admission and mask upstream responses, redirects and connection errors", async () => {
  for (const code of [301, 401, 403, 429, 500]) {
    const res = await forwardRelay(request(), env, () => new Response("provider detail", { status: code }));
    assert.equal(res.status, code === 401 || code === 403 ? code : 502);
    assert.equal(await res.text(), "");
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.equal((await forwardRelay(request(), env, () => { throw new Error("sensitive URL"); })).status, 502);
});
