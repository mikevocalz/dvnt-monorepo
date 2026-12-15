import { test } from "node:test";
import assert from "node:assert/strict";
import { createSignUpStep1Store } from "./signup-step1-store.ts";
import { createSignUpStep2Store } from "./signup-step2-store.ts";

test("SignUpStep1 stores seed the password draft and stay independent", () => {
  const first = createSignUpStep1Store("seeded-secret");
  const second = createSignUpStep1Store("");
  assert.equal(first.getState().password, "seeded-secret");
  first.getState().setPassword("changed");
  first.getState().setUsernameStatus("taken");
  first.getState().setUsernameSuggestions(["x_1"]);
  first.getState().setDobError("Please enter your date of birth");
  assert.equal(second.getState().password, "");
  assert.equal(second.getState().usernameStatus, "idle");
  assert.deepEqual(second.getState().usernameSuggestions, []);
  assert.equal(second.getState().dobError, "");
});

test("a fresh SignUpStep1 store does not inherit a previous draft", () => {
  const previous = createSignUpStep1Store("");
  previous.getState().setPassword("typed-then-left");
  const reopened = createSignUpStep1Store("");
  assert.equal(reopened.getState().password, "");
});

test("SignUpStep2 stores start on the requested tab and keep attempts apart", () => {
  const selfie = createSignUpStep2Store("selfie");
  const id = createSignUpStep2Store("id");
  assert.equal(selfie.getState().activeTab, "selfie");
  assert.equal(id.getState().activeTab, "id");
  selfie.getState().setFailedAttempts(2);
  selfie.getState().setMatchConfidence(0.4);
  assert.equal(id.getState().failedAttempts, 0);
  assert.equal(id.getState().matchConfidence, null);
});
