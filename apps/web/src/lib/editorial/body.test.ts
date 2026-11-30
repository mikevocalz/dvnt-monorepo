import { test } from "node:test";
import assert from "node:assert/strict";
import {
  readBodyWithCap,
  parseJsonObject,
  streamFromString,
  validateDispatcherBody,
  BodyTooLargeError,
  InvalidJsonError,
  EDITORIAL_MAX_BODY_BYTES,
} from "./body.ts";

test("reads a body within the cap", async () => {
  const text = await readBodyWithCap(streamFromString('{"jobId":"a","idempotencyKey":"12345678"}'));
  assert.equal(text, '{"jobId":"a","idempotencyKey":"12345678"}');
});

test("rejects a body exceeding the cap", async () => {
  const oversized = "x".repeat(EDITORIAL_MAX_BODY_BYTES + 1);
  await assert.rejects(
    () => readBodyWithCap(streamFromString(oversized)),
    (error) => error instanceof BodyTooLargeError,
  );
});

test("accepts a body exactly at the cap", async () => {
  const exact = "x".repeat(EDITORIAL_MAX_BODY_BYTES);
  const text = await readBodyWithCap(streamFromString(exact));
  assert.equal(text.length, EDITORIAL_MAX_BODY_BYTES);
});

test("rejects invalid json and non-object json", () => {
  assert.throws(() => parseJsonObject("not json"), InvalidJsonError);
  assert.throws(() => parseJsonObject("[1,2]"), InvalidJsonError);
  assert.throws(() => parseJsonObject("42"), InvalidJsonError);
});

test("validates the dispatcher body shape", () => {
  const ok = validateDispatcherBody({ jobId: "job-1", idempotencyKey: "12345678" });
  assert.equal(ok.jobId, "job-1");
  assert.throws(() => validateDispatcherBody({ idempotencyKey: "12345678" }));
  assert.throws(() => validateDispatcherBody({ jobId: "job-1", idempotencyKey: "short" }));
  assert.throws(() => validateDispatcherBody({ jobId: "", idempotencyKey: "12345678" }));
  assert.throws(() => validateDispatcherBody({ jobId: "job-1", idempotencyKey: "x".repeat(200) }));
  assert.throws(() => validateDispatcherBody({ jobId: 42, idempotencyKey: "12345678" }));
});
