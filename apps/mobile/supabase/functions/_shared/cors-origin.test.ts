import assert from "node:assert/strict";
import test from "node:test";
import {
  allowedCorsOrigin,
  buildCorsOriginPolicy,
  corsHeadersFor,
  parsePreviewSuffix,
  previewTrustedOrigin,
} from "./cors-origin.ts";

const BASE = { "Access-Control-Allow-Credentials": "true" };
const noPreviews = buildCorsOriginPolicy("", "");
const withPreviews = buildCorsOriginPolicy("", "-dvnt.vercel.app");

test("an origin DVNT does not control gets no allow-origin header", () => {
  for (const origin of [
    "https://attacker.example",
    "https://dvntapp.live.attacker.example",
    "https://evil.vercel.app",
    "http://dvntapp.live",
    "https://dvntapp.live:8443",
    "null",
  ]) {
    assert.equal(allowedCorsOrigin(origin, noPreviews), null, origin);
    const headers = corsHeadersFor(origin, noPreviews, BASE);
    assert.equal("Access-Control-Allow-Origin" in headers, false, origin);
    assert.equal(headers.Vary, "Origin");
  }
});

test("first-party web origins are echoed exactly with credentials", () => {
  for (const origin of [
    "https://dvntapp.live",
    "https://www.dvntapp.live",
    "https://blog.dvntapp.live",
    "https://dvnt-blog.vercel.app",
    "http://localhost:3000",
    "http://localhost:5173",
    "http://localhost:8081",
  ]) {
    const headers = corsHeadersFor(origin, noPreviews, BASE);
    assert.equal(headers["Access-Control-Allow-Origin"], origin);
    assert.equal(headers["Access-Control-Allow-Credentials"], "true");
    assert.equal(headers.Vary, "Origin");
  }
});

test("a request with no Origin is never answered with a wildcard", () => {
  for (const origin of [null, undefined, ""]) {
    const headers = corsHeadersFor(origin, noPreviews, BASE);
    assert.equal("Access-Control-Allow-Origin" in headers, false);
  }
});

test("origins listed in WEB_TRUSTED_ORIGINS are allowed; malformed entries are ignored", () => {
  const policy = buildCorsOriginPolicy(
    " https://staging.dvntapp.live , https://tickets.example.org/path, not a url, dvnt://x ,",
    "",
  );
  assert.equal(allowedCorsOrigin("https://staging.dvntapp.live", policy), "https://staging.dvntapp.live");
  assert.equal(allowedCorsOrigin("https://tickets.example.org", policy), "https://tickets.example.org");
  assert.equal(allowedCorsOrigin("https://other.example.org", policy), null);
});

test("a wildcard entry in WEB_TRUSTED_ORIGINS does not open CORS", () => {
  const policy = buildCorsOriginPolicy("https://*.vercel.app,*", "");
  assert.equal(allowedCorsOrigin("https://evil.vercel.app", policy), null);
  assert.equal(allowedCorsOrigin("https://attacker.example", policy), null);
});

test("the native app schemes are allowed", () => {
  for (const origin of ["dvnt://", "dvnt://auth", "exp+dvnt://expo-development-client", "exp://192.168.1.20:8081"]) {
    assert.equal(allowedCorsOrigin(origin, noPreviews), origin);
  }
  assert.equal(allowedCorsOrigin("dvntx://auth", noPreviews), null);
  assert.equal(allowedCorsOrigin("javascript://dvnt", noPreviews), null);
});

test("Vercel previews are refused unless the team suffix is configured", () => {
  const preview = "https://web-git-feature-dvnt.vercel.app";
  assert.equal(allowedCorsOrigin(preview, noPreviews), null);
  assert.equal(allowedCorsOrigin(preview, withPreviews), preview);
});

test("the preview suffix matches the team's hosts only", () => {
  for (const origin of [
    "https://evil.vercel.app",
    "https://web-dvnt.vercel.app.attacker.example",
    "http://web-dvnt.vercel.app",
    "https://web-dvnt.vercel.app:444",
    "https://a.b-dvnt.vercel.app",
    "https://-dvnt.vercel.app",
    "https://web-dvntx.vercel.app",
  ]) {
    assert.equal(allowedCorsOrigin(origin, withPreviews), null, origin);
  }
});

test("a suffix that would restore the bare wildcard is rejected", () => {
  for (const value of [".vercel.app", "vercel.app", "*.vercel.app", "-dvnt.app", ".app", "-", "", null, undefined, "https://x-dvnt.vercel.app"]) {
    assert.equal(parsePreviewSuffix(value), null, String(value));
    assert.equal(previewTrustedOrigin(value), null, String(value));
  }
  const open = buildCorsOriginPolicy("", ".vercel.app");
  assert.equal(allowedCorsOrigin("https://evil.vercel.app", open), null);
});

test("the trusted-origin pattern is built from the same validated suffix", () => {
  assert.equal(parsePreviewSuffix(" -DVNT.vercel.app "), "-dvnt.vercel.app");
  assert.equal(previewTrustedOrigin("-dvnt.vercel.app"), "https://*-dvnt.vercel.app");
  assert.equal(previewTrustedOrigin(".preview.dvntapp.live"), "https://*.preview.dvntapp.live");
});
