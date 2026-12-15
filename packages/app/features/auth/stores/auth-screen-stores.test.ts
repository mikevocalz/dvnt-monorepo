import { test } from "node:test";
import assert from "node:assert/strict";
import { createAppleButtonStore } from "./apple-button-store.ts";
import { useForgotPasswordStore } from "./forgot-password-store.ts";
import { useResetPasswordStore } from "./reset-password-store.ts";
import { useVerifyEmailStore } from "./verify-email-store.ts";
import { useSignupWebStore } from "./signup-web-store.ts";
import { useWelcomeStore } from "./welcome-store.ts";

test("two AppleButton stores keep separate loading state", () => {
  const first = createAppleButtonStore();
  const second = createAppleButtonStore();
  first.getState().setIsLoading(true);
  assert.equal(first.getState().isLoading, true);
  assert.equal(second.getState().isLoading, false);
});

test("auth screen stores return to their initial values on reset", () => {
  const forgot = useForgotPasswordStore.getState();
  forgot.setIsSubmitting(true);
  forgot.setSubmittedEmail("a@example.com");
  forgot.reset();
  assert.deepEqual(
    { isSubmitting: useForgotPasswordStore.getState().isSubmitting, submittedEmail: useForgotPasswordStore.getState().submittedEmail },
    { isSubmitting: false, submittedEmail: null },
  );

  useResetPasswordStore.getState().setStatus("success");
  useResetPasswordStore.getState().setIsSubmitting(true);
  useResetPasswordStore.getState().reset();
  assert.equal(useResetPasswordStore.getState().status, "checking");
  assert.equal(useResetPasswordStore.getState().isSubmitting, false);

  useVerifyEmailStore.getState().setStatus("error");
  useVerifyEmailStore.getState().reset();
  assert.equal(useVerifyEmailStore.getState().status, "checking");

  const signup = useSignupWebStore.getState();
  signup.setActiveStep(2);
  signup.setAgreedToTerms(true);
  signup.setLegalDoc("privacy");
  signup.setVerificationStartError("nope");
  signup.setIsSubmitting(true);
  signup.reset();
  const after = useSignupWebStore.getState();
  assert.equal(after.activeStep, 0);
  assert.equal(after.agreedToTerms, false);
  assert.equal(after.legalDoc, null);
  assert.equal(after.verificationStartError, null);
  assert.equal(after.isSubmitting, false);
});

test("welcome identity accepts functional updates and resets to empty", () => {
  const welcome = useWelcomeStore.getState();
  welcome.reset();
  welcome.setIdentity(["a"]);
  welcome.setIdentity((prev) => [...prev, "b"]);
  assert.deepEqual(useWelcomeStore.getState().identity, ["a", "b"]);
  welcome.setStep(2);
  welcome.setCheck("needed");
  welcome.reset();
  assert.deepEqual(useWelcomeStore.getState().identity, []);
  assert.equal(useWelcomeStore.getState().step, 0);
  assert.equal(useWelcomeStore.getState().check, "checking");
});
