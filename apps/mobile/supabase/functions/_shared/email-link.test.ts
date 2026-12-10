import assert from "node:assert/strict";
import test from "node:test";
import { redactAuthPath, webFirstPartyEmailLink } from "./email-link.ts";

const EDGE = "https://project.supabase.co/functions/v1/auth/api/auth";
const reset = (callback = "") =>
  `${EDGE}/reset-password/tok123?callbackURL=${encodeURIComponent(callback)}`;

test("a reset requested from the web app lands on that app's reset page", () => {
  assert.equal(
    webFirstPartyEmailLink(reset(), "https://dvntapp.live"),
    "https://dvntapp.live/auth/reset-password?token=tok123",
  );
  assert.equal(
    webFirstPartyEmailLink(reset(), "http://localhost:3000"),
    "http://localhost:3000/auth/reset-password?token=tok123",
  );
});

test("a forged Origin header never receives the token", () => {
  for (const origin of [
    "https://attacker.example",
    "https://dvntapp.live.attacker.example",
    "https://evil.vercel.app",
  ]) {
    assert.equal(
      webFirstPartyEmailLink(reset(), origin),
      "https://dvntapp.live/auth/reset-password?token=tok123",
      origin,
    );
  }
});

test("a callback on an origin DVNT does not own is ignored", () => {
  assert.equal(
    webFirstPartyEmailLink(reset("https://evil.vercel.app/steal"), null),
    "https://dvntapp.live/auth/reset-password?token=tok123",
  );
});

test("a first-party callback keeps its page and query", () => {
  assert.equal(
    webFirstPartyEmailLink(
      reset("https://dvntapp.live/auth/reset-password?from=settings"),
      null,
    ),
    "https://dvntapp.live/auth/reset-password?from=settings&token=tok123",
  );
});

test("an app-scheme callback keeps the edge link", () => {
  assert.equal(webFirstPartyEmailLink(reset("dvnt://reset"), null), null);
});

test("verification links go to the verify page", () => {
  assert.equal(
    webFirstPartyEmailLink(`${EDGE}/verify-email?token=v1&callbackURL=/`, null),
    "https://dvntapp.live/auth/verify-email?token=v1",
  );
});

test("a link with no token is left alone", () => {
  assert.equal(webFirstPartyEmailLink(`${EDGE}/session`, null), null);
  assert.equal(webFirstPartyEmailLink("not a url", null), null);
});

test("logged paths never carry a reset or verify token", () => {
  assert.equal(
    redactAuthPath("/auth/api/auth/reset-password/tok123"),
    "/auth/api/auth/reset-password/[redacted]",
  );
  assert.equal(
    redactAuthPath("/auth/api/auth/sign-in/email"),
    "/auth/api/auth/sign-in/email",
  );
});
