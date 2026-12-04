import assert from "node:assert/strict";
import { test } from "node:test";
import { webSignupBirthday } from "./web-signup-birthday.ts";
import { canonicalWebLogin, googleLoginFailurePath, googleLoginNotice, webGoogleCallbacks } from "./web-google-signin.ts";

const now = new Date("2026-12-04T12:00:00Z");
const event = "/feed/events/133?ref=PLAY#tickets";
const returnTo = encodeURIComponent(event);

test("US birthday entry accepts slashes and digits and keeps old unambiguous formats working", () => {
  for (const input of ["02292000", "02/29/2000", "2/29/2000", "20000229", "2000-02-29"]) {
    assert.deepEqual(webSignupBirthday(input, now), { iso: "2000-02-29", error: null });
  }
});

test("birthday entry still rejects missing, malformed, impossible, and underage dates", () => {
  for (const input of ["", "2", "02/29/2001", "02302000", "02/29/2000a", "13/02/2000", "12/05/2008", "2009-01-01", "12/05/2026"]) {
    assert.equal(webSignupBirthday(input, now).iso, null, input);
    assert.equal(typeof webSignupBirthday(input, now).error, "string");
  }
  assert.equal(webSignupBirthday("12042008", now).iso, "2008-12-04");
});

test("the www login hands off to the registered OAuth origin preserving the exact event context", () => {
  assert.equal(canonicalWebLogin(new URL(`https://www.dvntapp.live/auth/login?returnTo=${returnTo}`))?.href,
    `https://dvntapp.live/auth/login?returnTo=${returnTo}`);
  for (const path of [
    "https://dvntapp.live/auth/login", "https://www.dvntapp.live/auth/signup",
    "https://www.dvntapp.live/api/auth/callback/google", "https://www.dvntapp.live/public/events/133",
  ]) assert.equal(canonicalWebLogin(new URL(path)), null);
});

test("Google returns to absolute first-party URLs, retaining only safe in-app intent", () => {
  const urls = webGoogleCallbacks("https://dvntapp.live", event);
  for (const result of Object.values(urls)) {
    const u = new URL(result);
    assert.equal(u.origin, "https://dvntapp.live");
    assert.equal(u.searchParams.get("returnTo"), event);
    assert.equal(u.searchParams.get("social"), "google");
  }
  assert.equal(new URL(webGoogleCallbacks("https://dvntapp.live", "//example.invalid").callbackURL).searchParams.has("returnTo"), false);
});

test("new-account and interrupted Google flows display distinct, actionable messages", () => {
  assert.equal(googleLoginNotice("?error=signup_disabled"), null);
  assert.equal(googleLoginNotice("?social=google&error=signup_disabled")?.signup, true);
  assert.match(googleLoginNotice("?social=google&error=access_denied")?.message ?? "", /canceled/);
  const retry = new URL(googleLoginFailurePath(event), "https://dvntapp.live");
  assert.equal(retry.searchParams.get("returnTo"), event);
  assert.match(googleLoginNotice(retry.search)?.message ?? "", /didn’t finish/);
});
