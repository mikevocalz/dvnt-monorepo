export type QueryResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

export type SupabaseLike = {
  rpc(name: string, args?: Record<string, unknown>): Promise<QueryResult>;
};

export type ClaimedJob = Record<string, unknown>;

export type UnitResult =
  | {
    jobId: string;
    type: string;
    outcome: "accepted" | "deferred" | "failed" | "defect";
    status?: number;
    code?: string;
  }
  | { jobId: string; type: string; outcome: "timed_out"; code: string };

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;
export type WaitUntilLike = (promise: Promise<unknown>) => void;

export interface DispatcherConfig {
  cronSecret: string;
  serviceSecret: string;
  renderSecret: string;
  generationWorkerUrl: string;
  renderWorkerUrl: string;
  publisherUrl: string;
}

export interface DispatcherDeps extends DispatcherConfig {
  supabase: SupabaseLike;
  budgetMs?: number;
  unitTimeoutMs?: number;
  maxClaims?: number;
  waitUntil?: WaitUntilLike;
  fetcher?: FetchLike;
}

const DEFAULT_BUDGET_MS = 3500;
// Generation can run for 120 seconds. This default leaves margin inside the
// minimum 150 second Edge Function wall-clock window.
const DEFAULT_UNIT_TIMEOUT_MS = 125_000;
const DEFAULT_MAX_ATTEMPTS = 5;
const BASE_BACKOFF_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 1800;

export function resolveDispatcherConfig(
  env: Record<string, string | undefined>,
): DispatcherConfig {
  const supabaseUrl = env.SUPABASE_URL || "";
  const sharedWorkerUrl = env.EDITORIAL_WEB_WORKER_URL || env.EDITORIAL_WORKER_URL || "";
  return {
    cronSecret: env.EDITORIAL_CRON_SECRET || "",
    serviceSecret: env.EDITORIAL_SERVICE_SECRET || "",
    renderSecret: env.EDITORIAL_RENDER_SECRET || "",
    generationWorkerUrl: env.EDITORIAL_GENERATION_WORKER_URL || sharedWorkerUrl,
    renderWorkerUrl: env.EDITORIAL_RENDER_WORKER_URL || sharedWorkerUrl,
    publisherUrl: env.EDITORIAL_PUBLISHER_URL ||
      (supabaseUrl
        ? `${supabaseUrl.replace(/\/$/, "")}/functions/v1/editorial-publisher`
        : ""),
  };
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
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
  const maxAttempts = Math.max(
    1,
    Math.floor(numberValue(maxAttemptsValue) || DEFAULT_MAX_ATTEMPTS),
  );
  const dead = attemptCount >= maxAttempts;
  const delaySeconds = Math.min(
    BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attemptCount - 1),
    MAX_BACKOFF_SECONDS,
  );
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
  fetcher: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetcher(url, { ...init, signal: controller.signal });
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
  if (result.error) {
    throw new Error(result.error.message || "editorial completion failed");
  }
}

async function releaseDeferredJob(
  supabase: SupabaseLike,
  job: ClaimedJob,
): Promise<void> {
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

async function markSystemDefect(
  supabase: SupabaseLike,
  job: ClaimedJob,
  code: string,
): Promise<void> {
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

async function markDispatchFailure(
  supabase: SupabaseLike,
  job: ClaimedJob,
  code: string,
): Promise<void> {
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

function abortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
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
  renderSecret: string,
  fetcher: FetchLike,
): Promise<UnitResult> {
  const id = jobId(job) || "unknown";
  const key = idempotencyKey(job);
  if (!key) {
    await markSystemDefect(supabase, job, "idempotency_missing");
    return { jobId: id, type, outcome: "defect", code: "idempotency_missing" };
  }

  try {
    const response = await fetchWithTimeout(fetcher, url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-editorial-render-secret": renderSecret,
      },
      body: JSON.stringify({ jobId: id, idempotencyKey: key }),
    }, timeoutMs);
    if (response.ok) {
      return { jobId: id, type, outcome: "accepted", status: response.status };
    }
    await markDispatchFailure(supabase, job, `${type}_worker_refused`);
    return {
      jobId: id,
      type,
      outcome: "failed",
      status: response.status,
      code: `${type}_worker_refused`,
    };
  } catch (error) {
    if (abortError(error)) {
      return { jobId: id, type, outcome: "timed_out", code: "unit_timeout" };
    }
    await markDispatchFailure(supabase, job, `${type}_worker_unreachable`);
    return {
      jobId: id,
      type,
      outcome: "failed",
      code: `${type}_worker_unreachable`,
    };
  }
}

async function invokePublishJob(
  supabase: SupabaseLike,
  job: ClaimedJob,
  timeoutMs: number,
  publisherUrl: string,
  serviceSecret: string,
  fetcher: FetchLike,
): Promise<UnitResult> {
  const id = jobId(job) || "unknown";
  const key = idempotencyKey(job);
  if (!key) {
    await markSystemDefect(supabase, job, "idempotency_missing");
    return {
      jobId: id,
      type: "publish",
      outcome: "defect",
      code: "idempotency_missing",
    };
  }

  try {
    const response = await fetchWithTimeout(fetcher, publisherUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-editorial-service-secret": serviceSecret,
      },
      body: JSON.stringify({ jobId: id, idempotencyKey: key }),
    }, timeoutMs);
    if (response.ok) {
      return {
        jobId: id,
        type: "publish",
        outcome: "accepted",
        status: response.status,
      };
    }
    return {
      jobId: id,
      type: "publish",
      outcome: "failed",
      status: response.status,
      code: "publisher_refused",
    };
  } catch (error) {
    if (abortError(error)) {
      return {
        jobId: id,
        type: "publish",
        outcome: "timed_out",
        code: "unit_timeout",
      };
    }
    await markDispatchFailure(supabase, job, "publisher_unreachable");
    return {
      jobId: id,
      type: "publish",
      outcome: "failed",
      code: "publisher_unreachable",
    };
  }
}

function claimedJobs(data: unknown): ClaimedJob[] {
  if (Array.isArray(data)) {
    return data.filter((row): row is ClaimedJob =>
      typeof row === "object" && row !== null
    );
  }
  if (
    typeof data === "object" && data !== null &&
    Array.isArray((data as { jobs?: unknown }).jobs)
  ) {
    return (data as { jobs: unknown[] }).jobs.filter((row): row is ClaimedJob =>
      typeof row === "object" && row !== null
    );
  }
  return [];
}

type StartedUnit = {
  result: UnitResult;
  work?: Promise<UnitResult>;
};

async function startJobDispatch(
  supabase: SupabaseLike,
  job: ClaimedJob,
  timeoutMs: number,
  deps: DispatcherDeps,
  fetcher: FetchLike,
): Promise<StartedUnit> {
  const id = jobId(job) || "unknown";
  const type = jobType(job);
  const key = idempotencyKey(job);
  const supported = type === "generate" || type === "horoscope_generate" ||
    type === "ingest" || type === "plan" || type === "render" ||
    type === "publish";

  if (!supported) {
    await markSystemDefect(supabase, job, "unknown_job_type");
    return {
      result: {
        jobId: id,
        type: type || "unknown",
        outcome: "defect",
        code: "unknown_job_type",
      },
    };
  }
  if (!key) {
    await markSystemDefect(supabase, job, "idempotency_missing");
    return {
      result: {
        jobId: id,
        type,
        outcome: "defect",
        code: "idempotency_missing",
      },
    };
  }

  let invocation: Promise<UnitResult>;
  try {
    // Async invocation starts the fetch before its first await, so the response
    // can be accepted immediately after this call returns a promise.
    if (
      type === "generate" || type === "horoscope_generate" ||
      type === "ingest" || type === "plan"
    ) {
      invocation = invokeWebWorkerJob(
        supabase,
        job,
        timeoutMs,
        deps.generationWorkerUrl,
        type,
        deps.renderSecret,
        fetcher,
      );
    } else if (type === "render") {
      invocation = invokeWebWorkerJob(
        supabase,
        job,
        timeoutMs,
        deps.renderWorkerUrl,
        "render",
        deps.renderSecret,
        fetcher,
      );
    } else {
      invocation = invokePublishJob(
        supabase,
        job,
        timeoutMs,
        deps.publisherUrl,
        deps.serviceSecret,
        fetcher,
      );
    }
  } catch {
    const code = type === "publish"
      ? "publisher_unreachable"
      : `${type}_worker_unreachable`;
    await markDispatchFailure(supabase, job, code);
    return { result: { jobId: id, type, outcome: "failed", code } };
  }

  const work = invocation.catch(async (): Promise<UnitResult> => {
    const code = type === "publish"
      ? "publisher_dispatch_failed"
      : `${type}_dispatch_failed`;
    console.error("[editorial-dispatcher] background dispatch failed");
    await markDispatchFailure(supabase, job, code);
    return { jobId: id, type, outcome: "failed", code };
  });

  return {
    result: {
      jobId: id,
      type,
      outcome: "accepted",
      status: 202,
      code: "dispatch_accepted",
    },
    work,
  };
}

export function dispatchTimeoutMs(
  durableBackground: boolean,
  unitTimeoutMs: number,
  remainingMs: number,
): number {
  if (durableBackground) return unitTimeoutMs;
  return Math.min(unitTimeoutMs, Math.max(500, remainingMs - 200));
}

function summaryBody(
  jobs: ClaimedJob[],
  results: UnitResult[],
  startedAt: number,
): Record<string, unknown> {
  return {
    claimed: jobs.length,
    accepted: results.filter((result) => result.outcome === "accepted").length,
    failed: results.filter((result) => result.outcome === "failed").length,
    timedOut: results.filter((result) => result.outcome === "timed_out").length,
    defects: results.filter((result) => result.outcome === "defect").length,
    elapsedMs: Date.now() - startedAt,
    results,
  };
}

export async function handleDispatcherRequest(
  req: Request,
  deps: DispatcherDeps,
): Promise<Response> {
  if (req.method !== "POST") {
    return json({
      ok: false,
      error: { code: "method_not_allowed", message: "Method not allowed" },
    }, 405);
  }
  if (!deps.cronSecret) {
    return json({
      ok: false,
      error: {
        code: "not_configured",
        message: "EDITORIAL_CRON_SECRET is not set",
      },
    }, 503);
  }
  if (!secretsEqual(req.headers.get("x-cron-secret"), deps.cronSecret)) {
    return json({
      ok: false,
      error: { code: "unauthorized", message: "Forbidden" },
    }, 403);
  }
  if (
    !deps.generationWorkerUrl ||
    !deps.renderWorkerUrl ||
    !deps.renderSecret ||
    !deps.publisherUrl ||
    !deps.serviceSecret
  ) {
    return json({
      ok: false,
      error: {
        code: "not_configured",
        message: "Editorial worker configuration is incomplete",
      },
    }, 503);
  }

  const startedAt = Date.now();
  const budgetMs = deps.budgetMs || DEFAULT_BUDGET_MS;
  const unitTimeoutMs = deps.unitTimeoutMs || DEFAULT_UNIT_TIMEOUT_MS;
  const maxClaims = deps.maxClaims || 3;
  const fetcher = deps.fetcher ||
    ((url: string, init: RequestInit) => fetch(url, init));
  const supabase = deps.supabase;

  try {
    const expired = await supabase.rpc("editorial_expire_stale_jobs");
    if (expired.error) {
      console.error("[editorial-dispatcher] stale-job expiry failed");
      return json({
        ok: false,
        error: {
          code: "expire_failed",
          message: "Could not expire stale editorial jobs",
        },
      }, 500);
    }

    const claimed = await supabase.rpc("editorial_claim_jobs", {
      p_limit: maxClaims,
    });
    if (claimed.error) {
      console.error("[editorial-dispatcher] claim failed");
      return json({
        ok: false,
        error: {
          code: "claim_failed",
          message: "Could not claim editorial jobs",
        },
      }, 500);
    }

    const jobs = claimedJobs(claimed.data).slice(0, maxClaims);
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
          results: jobs.map((job) => ({
            jobId: jobId(job),
            outcome: "deferred",
            code: "time_budget_exhausted",
          })),
        },
      });
    }

    const timeout = dispatchTimeoutMs(
      Boolean(deps.waitUntil),
      unitTimeoutMs,
      remainingMs,
    );
    const started = await Promise.all(
      jobs.map((job) =>
        startJobDispatch(supabase, job, timeout, deps, fetcher)
      ),
    );
    const results = started.map((unit) => ({ ...unit.result }));
    const background = started
      .map((unit, index) => ({ index, work: unit.work }))
      .filter((unit): unit is { index: number; work: Promise<UnitResult> } =>
        Boolean(unit.work)
      );

    if (background.length > 0) {
      const allWork = Promise.all(background.map((unit) => unit.work));
      // EdgeRuntime.waitUntil is the durable path. Other runtimes cannot keep
      // work alive after the response, so they must finish it before replying.
      if (deps.waitUntil) {
        try {
          deps.waitUntil(allWork);
          return json(
            { ok: true, data: summaryBody(jobs, results, startedAt) },
            202,
          );
        } catch {
          console.error(
            "[editorial-dispatcher] background scheduling failed; awaiting dispatch work",
          );
        }
      }

      const finished = await allWork;
      finished.forEach((result, finishedIndex) => {
        results[background[finishedIndex].index] = result;
      });
    }

    return json({ ok: true, data: summaryBody(jobs, results, startedAt) });
  } catch {
    console.error("[editorial-dispatcher] unexpected failure");
    return json({
      ok: false,
      error: {
        code: "internal_error",
        message: "Editorial dispatcher failed safely",
      },
    }, 500);
  }
}
