/**
 * editorial-dispatcher Edge Function
 *
 * Cron entrypoint for editorial generation and publication jobs. It expires
 * stale claims, claims at most three due jobs, then hands each job to exactly
 * one server-only unit of work. The dispatcher sends job identifiers only;
 * source payloads stay in the database and secrets stay out of logs.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CRON_SECRET = Deno.env.get("EDITORIAL_CRON_SECRET") || "";
const SERVICE_SECRET = Deno.env.get("EDITORIAL_SERVICE_SECRET") || "";
const RENDER_SECRET = Deno.env.get("EDITORIAL_RENDER_SECRET") || CRON_SECRET;
// Generation and rendering are distinct workers with distinct endpoints.
// EDITORIAL_WORKER_URL exists only for deployments that intentionally run one
// shared worker service for both roles; prefer the dedicated variables.
const SHARED_WORKER_URL = Deno.env.get("EDITORIAL_WORKER_URL") || "";
const GENERATION_WORKER_URL =
  Deno.env.get("EDITORIAL_GENERATION_WORKER_URL") ||
  SHARED_WORKER_URL;
const RENDER_WORKER_URL =
  Deno.env.get("EDITORIAL_RENDER_WORKER_URL") ||
  SHARED_WORKER_URL;
const PUBLISHER_URL =
  Deno.env.get("EDITORIAL_PUBLISHER_URL") ||
  (SUPABASE_URL ? `${SUPABASE_URL.replace(/\/$/, "")}/functions/v1/editorial-publisher` : "");

const MAX_CLAIMS = 3;
const DEFAULT_BUDGET_MS = 3500;
const DEFAULT_UNIT_TIMEOUT_MS = 2500;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 1800;

type QueryResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

type SupabaseLike = {
  rpc(name: string, args?: Record<string, unknown>): Promise<QueryResult>;
};

type ClaimedJob = Record<string, unknown>;

type UnitResult =
  | { jobId: string; type: string; outcome: "accepted" | "deferred" | "failed" | "defect"; status?: number; code?: string }
  | { jobId: string; type: string; outcome: "timed_out"; code: string };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const parsed = Number(Deno.env.get(name) || "");
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

/* WebCrypto does not expose timingSafeEqual in Deno edge runtime, so compare
   bytes without an early mismatch exit. */
function secretsEqual(provided: string | null, expected: string): boolean {
  if (!provided || !expected) return false;
  const providedBytes = new TextEncoder().encode(provided);
  const expectedBytes = new TextEncoder().encode(expected);
  const length = Math.max(providedBytes.length, expectedBytes.length);
  let diff = providedBytes.length ^ expectedBytes.length;
  for (let index = 0; index < length; index += 1) {
    diff |= (providedBytes[index] ?? 0) ^ (expectedBytes[index] ?? 0);
  }
  return diff === 0;
}

function jobId(job: ClaimedJob): string | null {
  const value = job.id;
  if (typeof value === "string" && value.trim()) return value.trim();
  return null;
}

function jobType(job: ClaimedJob): string {
  const value = job.job_type;
  return typeof value === "string" ? value.trim().toLowerCase() : "";
}

function idempotencyKey(job: ClaimedJob): string | null {
  const value = job.idempotency_key;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function attempts(job: ClaimedJob): number {
  const value = Number(job.attempts);
  return Number.isSafeInteger(value) && value >= 0 ? value : 0;
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/* Local copy of the small backoff calculation. Edge deployments cannot import
   across sibling function directories. */
function failureTransition(
  previousAttempts: unknown,
  maxAttemptsValue: unknown,
  now = new Date(),
): {
  attempts: number;
  maxAttempts: number;
  status: "failed" | "dead";
  nextRunAt: string | null;
  backoff: Record<string, unknown>;
} {
  const numericAttempts = Math.floor(numberValue(previousAttempts) || 0);
  const attemptCount = Math.max(1, numericAttempts);
  const maxAttempts = Math.max(1, Math.floor(numberValue(maxAttemptsValue) || DEFAULT_MAX_ATTEMPTS));
  const dead = attemptCount >= maxAttempts;
  const delaySeconds = Math.min(BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attemptCount - 1), MAX_BACKOFF_SECONDS);
  const nextRun = dead ? null : new Date(now.getTime() + delaySeconds * 1000);
  return {
    attempts: attemptCount,
    maxAttempts,
    status: dead ? "dead" : "failed",
    nextRunAt: nextRun ? nextRun.toISOString() : null,
    backoff: {
      attempt: attemptCount,
      maxAttempts,
      baseSeconds: BASE_BACKOFF_SECONDS,
      delaySeconds: dead ? null : delaySeconds,
      calculatedAt: now.toISOString(),
    },
  };
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function completeJob(
  supabase: SupabaseLike,
  job: ClaimedJob,
  input: {
    status: "pending" | "failed" | "dead" | "cancelled";
    error: string | null;
    attempts: number | null;
    nextRunAt: string | null;
    backoff: Record<string, unknown> | null;
  },
): Promise<void> {
  const result = await supabase.rpc("editorial_complete_job", {
    p_job_id: job.id,
    p_status: input.status,
    p_post_id: null,
    p_error: input.error,
    p_attempts: input.attempts,
    p_next_run_at: input.nextRunAt,
    p_backoff: input.backoff,
  });
  if (result.error) throw new Error(result.error.message || "editorial completion failed");
}

async function releaseDeferredJob(supabase: SupabaseLike, job: ClaimedJob): Promise<void> {
  try {
    await completeJob(supabase, job, {
      status: "pending",
      error: "dispatcher_deferred",
      attempts: Math.max(0, attempts(job) - 1),
      nextRunAt: new Date().toISOString(),
      backoff: null,
    });
  } catch {
    console.warn("[editorial-dispatcher] deferred job release failed");
  }
}

async function markSystemDefect(supabase: SupabaseLike, job: ClaimedJob, code: string): Promise<void> {
  try {
    await completeJob(supabase, job, {
      status: "dead",
      error: code,
      attempts: null,
      nextRunAt: null,
      backoff: null,
    });
  } catch {
    console.error("[editorial-dispatcher] defect completion failed");
  }
}

async function markDispatchFailure(supabase: SupabaseLike, job: ClaimedJob, code: string): Promise<void> {
  const plan = failureTransition(job.attempts, job.max_attempts, new Date());
  try {
    await completeJob(supabase, job, {
      status: plan.status,
      error: code,
      attempts: plan.attempts,
      nextRunAt: plan.nextRunAt,
      backoff: plan.status === "failed" ? plan.backoff : null,
    });
  } catch {
    console.error("[editorial-dispatcher] failure completion failed");
  }
}

// Both web worker endpoints share one contract: POST {jobId, idempotencyKey}
// authenticated with x-editorial-render-secret. Only the target URL and the
// failure codes differ per role.
async function invokeWebWorkerJob(
  supabase: SupabaseLike,
  job: ClaimedJob,
  timeoutMs: number,
  url: string,
  type: string,
): Promise<UnitResult> {
  const id = jobId(job) || "unknown";
  const key = idempotencyKey(job);
  if (!key) {
    await markSystemDefect(supabase, job, "idempotency_missing");
    return { jobId: id, type, outcome: "defect", code: "idempotency_missing" };
  }

  try {
    const response = await fetchWithTimeout(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-editorial-render-secret": RENDER_SECRET,
      },
      body: JSON.stringify({ jobId: id, idempotencyKey: key }),
    }, timeoutMs);
    if (response.ok) {
      return { jobId: id, type, outcome: "accepted", status: response.status };
    }
    await markDispatchFailure(supabase, job, `${type}_worker_refused`);
    return { jobId: id, type, outcome: "failed", status: response.status, code: `${type}_worker_refused` };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { jobId: id, type, outcome: "timed_out", code: "unit_timeout" };
    }
    await markDispatchFailure(supabase, job, `${type}_worker_unreachable`);
    return { jobId: id, type, outcome: "failed", code: `${type}_worker_unreachable` };
  }
}

async function invokePublishJob(supabase: SupabaseLike, job: ClaimedJob, timeoutMs: number): Promise<UnitResult> {
  const id = jobId(job) || "unknown";
  const key = idempotencyKey(job);
  if (!key) {
    await markSystemDefect(supabase, job, "idempotency_missing");
    return { jobId: id, type: "publish", outcome: "defect", code: "idempotency_missing" };
  }

  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (SERVICE_SECRET) headers["x-editorial-service-secret"] = SERVICE_SECRET;
  else headers["x-cron-secret"] = CRON_SECRET;

  try {
    const response = await fetchWithTimeout(PUBLISHER_URL, {
      method: "POST",
      headers,
      body: JSON.stringify({ jobId: id, idempotencyKey: key }),
    }, timeoutMs);
    if (response.ok) {
      return { jobId: id, type: "publish", outcome: "accepted", status: response.status };
    }
    return { jobId: id, type: "publish", outcome: "failed", status: response.status, code: "publisher_refused" };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      return { jobId: id, type: "publish", outcome: "timed_out", code: "unit_timeout" };
    }
    await markDispatchFailure(supabase, job, "publisher_unreachable");
    return { jobId: id, type: "publish", outcome: "failed", code: "publisher_unreachable" };
  }
}

function claimedJobs(data: unknown): ClaimedJob[] {
  if (Array.isArray(data)) {
    return data.filter((row): row is ClaimedJob => typeof row === "object" && row !== null);
  }
  if (typeof data === "object" && data !== null && Array.isArray((data as { jobs?: unknown }).jobs)) {
    return ((data as { jobs: unknown[] }).jobs).filter((row): row is ClaimedJob => typeof row === "object" && row !== null);
  }
  return [];
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ ok: false, error: { code: "method_not_allowed", message: "Method not allowed" } }, 405);
  if (!CRON_SECRET) return json({ ok: false, error: { code: "not_configured", message: "EDITORIAL_CRON_SECRET is not set" } }, 503);
  if (!secretsEqual(req.headers.get("x-cron-secret"), CRON_SECRET)) {
    return json({ ok: false, error: { code: "unauthorized", message: "Forbidden" } }, 403);
  }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return json({ ok: false, error: { code: "not_configured", message: "Server configuration error" } }, 503);
  }
  if (!GENERATION_WORKER_URL || !RENDER_WORKER_URL || !RENDER_SECRET || !PUBLISHER_URL) {
    return json({ ok: false, error: { code: "not_configured", message: "Editorial worker configuration is incomplete" } }, 503);
  }

  const startedAt = Date.now();
  const budgetMs = positiveIntegerEnv("EDITORIAL_DISPATCH_BUDGET_MS", DEFAULT_BUDGET_MS);
  const unitTimeoutMs = positiveIntegerEnv("EDITORIAL_UNIT_TIMEOUT_MS", DEFAULT_UNIT_TIMEOUT_MS);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  }) as unknown as SupabaseLike;

  try {
    const expired = await supabase.rpc("editorial_expire_stale_jobs");
    if (expired.error) {
      console.error("[editorial-dispatcher] stale-job expiry failed");
      return json({ ok: false, error: { code: "expire_failed", message: "Could not expire stale editorial jobs" } }, 500);
    }

    const claimed = await supabase.rpc("editorial_claim_jobs", { p_limit: MAX_CLAIMS });
    if (claimed.error) {
      console.error("[editorial-dispatcher] claim failed");
      return json({ ok: false, error: { code: "claim_failed", message: "Could not claim editorial jobs" } }, 500);
    }

    const jobs = claimedJobs(claimed.data).slice(0, MAX_CLAIMS);
    if (jobs.length === 0) {
      return json({ ok: true, data: { claimed: 0, results: [] } });
    }

    const remainingMs = budgetMs - (Date.now() - startedAt);
    if (remainingMs < 500) {
      await Promise.all(jobs.map((job) => releaseDeferredJob(supabase, job)));
      return json({
        ok: true,
        data: {
          claimed: jobs.length,
          deferred: jobs.length,
          results: jobs.map((job) => ({ jobId: jobId(job), outcome: "deferred", code: "time_budget_exhausted" })),
        },
      });
    }

    const timeout = Math.min(unitTimeoutMs, Math.max(500, remainingMs - 200));
    const results = await Promise.all(jobs.map(async (job): Promise<UnitResult> => {
      const id = jobId(job) || "unknown";
      const type = jobType(job);
      if (type === "generate" || type === "horoscope_generate") {
        return await invokeWebWorkerJob(supabase, job, timeout, GENERATION_WORKER_URL, type);
      }
      if (type === "render") return await invokeWebWorkerJob(supabase, job, timeout, RENDER_WORKER_URL, "render");
      if (type === "publish") return await invokePublishJob(supabase, job, timeout);
      await markSystemDefect(supabase, job, "unknown_job_type");
      return { jobId: id, type: type || "unknown", outcome: "defect", code: "unknown_job_type" };
    }));

    return json({
      ok: true,
      data: {
        claimed: jobs.length,
        accepted: results.filter((result) => result.outcome === "accepted").length,
        failed: results.filter((result) => result.outcome === "failed").length,
        timedOut: results.filter((result) => result.outcome === "timed_out").length,
        defects: results.filter((result) => result.outcome === "defect").length,
        elapsedMs: Date.now() - startedAt,
        results,
      },
    });
  } catch {
    console.error("[editorial-dispatcher] unexpected failure");
    return json({ ok: false, error: { code: "internal_error", message: "Editorial dispatcher failed safely" } }, 500);
  }
});
