import test from "node:test";
import assert from "node:assert/strict";
import { buildEditorialCompletionArgs } from "./server-supabase.ts";

const job = {
  id: "job-1",
  attempts: 1,
  max_attempts: 3,
  job_type: "generate",
} as const;

test("failed generation jobs carry retry metadata required by the SQL contract", () => {
  const now = new Date("2026-11-29T12:00:00.000Z");
  const args = buildEditorialCompletionArgs(job, "failed", "model timeout", now);
  assert.equal(args.p_job_id, "job-1");
  assert.equal(args.p_status, "failed");
  assert.equal(args.p_attempts, 1);
  assert.equal(typeof args.p_next_run_at, "string");
  assert.ok(Date.parse(String(args.p_next_run_at)) > now.getTime());
  assert.equal((args.p_backoff as { delaySeconds?: number }).delaySeconds, 60);
});

test("failed jobs at max attempts become dead without retry fields", () => {
  const args = buildEditorialCompletionArgs({ ...job, attempts: 3 }, "failed", "model timeout");
  assert.equal(args.p_status, "dead");
  assert.equal(args.p_next_run_at, null);
  assert.equal(args.p_backoff, null);
});

test("successful completion uses the exact SQL parameter names", () => {
  const args = buildEditorialCompletionArgs(job, "succeeded");
  assert.equal(args.p_status, "succeeded");
  assert.equal(args.p_error, null);
  assert.equal(args.p_post_id, null);
  assert.equal(args.p_attempts, null);
  assert.equal(args.p_next_run_at, null);
  assert.equal(args.p_backoff, null);
});
