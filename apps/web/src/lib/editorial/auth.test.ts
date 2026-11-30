import { test } from "node:test";
import assert from "node:assert/strict";
import { verifyEditorialSecret, secretFromHeaders } from "./auth.ts";

const env = {
  EDITORIAL_RENDER_SECRET: "render-secret-value",
  EDITORIAL_CRON_SECRET: "cron-secret-value",
};

test("refuses when no secret is presented", () => {
  assert.equal(verifyEditorialSecret(null, env).ok, false);
  assert.equal(verifyEditorialSecret(undefined, env).ok, false);
  assert.equal(verifyEditorialSecret("", env).ok, false);
});

test("refuses a wrong secret", () => {
  assert.equal(verifyEditorialSecret("wrong-secret", env).ok, false);
  assert.equal(verifyEditorialSecret("render-secret-valuf", env).ok, false);
});

test("accepts either configured secret", () => {
  assert.deepEqual(verifyEditorialSecret("render-secret-value", env), { ok: true, kind: "render" });
  assert.deepEqual(verifyEditorialSecret("cron-secret-value", env), { ok: true, kind: "cron" });
});

test("refuses everything when no secrets are configured", () => {
  assert.equal(verifyEditorialSecret("render-secret-value", {}).ok, false);
});

test("refuses overlong secrets without throwing", () => {
  assert.equal(verifyEditorialSecret("x".repeat(500), env).ok, false);
});

test("reads the dispatcher header name", () => {
  const headers = new Headers({ "x-editorial-render-secret": "abc" });
  assert.equal(secretFromHeaders(headers), "abc");
  assert.equal(secretFromHeaders(new Headers()), null);
});
