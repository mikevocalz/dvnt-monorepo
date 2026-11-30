import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  type ClaimedJob,
  type DispatcherDeps,
  dispatchTimeoutMs,
  handleDispatcherRequest,
  type QueryResult,
  resolveDispatcherConfig,
  type SupabaseLike,
} from "./dispatcher-core.ts";

const CRON_SECRET = "test-cron-secret";
const SERVICE_SECRET = "test-service-secret";
const RENDER_SECRET = "test-render-secret";
const JOB_ID = "00000000-0000-4000-8000-000000000001";
const KEY = "editorial_test_key_001";

function job(type = "publish"): ClaimedJob {
  return {
    id: JOB_ID,
    status: "claimed",
    job_type: type,
    idempotency_key: KEY,
    attempts: 1,
    max_attempts: 3,
  };
}

class FakeSupabase implements SupabaseLike {
  completions: Record<string, unknown>[] = [];
  rpcNames: string[] = [];

  constructor(private readonly rows: ClaimedJob[]) {}

  rpc(name: string, args?: Record<string, unknown>): Promise<QueryResult> {
    this.rpcNames.push(name);
    if (name === "editorial_claim_jobs") {
      return Promise.resolve({ data: this.rows, error: null });
    }
    if (name === "editorial_complete_job") {
      this.completions.push(args || {});
      return Promise.resolve({ data: null, error: null });
    }
    return Promise.resolve({ data: null, error: null });
  }
}

function request(): Request {
  return new Request("https://functions.test/editorial-dispatcher", {
    method: "POST",
    headers: { "x-cron-secret": CRON_SECRET },
  });
}

function deps(
  supabase: SupabaseLike,
  overrides: Partial<DispatcherDeps> = {},
): DispatcherDeps {
  return {
    cronSecret: CRON_SECRET,
    serviceSecret: SERVICE_SECRET,
    renderSecret: RENDER_SECRET,
    generationWorkerUrl: "https://worker.test/generate",
    renderWorkerUrl: "https://worker.test/render",
    publisherUrl: "https://functions.test/editorial-publisher",
    supabase,
    budgetMs: 3500,
    unitTimeoutMs: 1000,
    fetcher: () => Promise.resolve(new Response(null, { status: 200 })),
    ...overrides,
  };
}

function errorCode(body: Record<string, unknown>): string {
  const error = body.error as Record<string, unknown> | undefined;
  return String(error?.code || "");
}

Deno.test("configuration keeps render and service secrets distinct while allowing only the shared worker URL fallback", () => {
  const resolved = resolveDispatcherConfig({
    SUPABASE_URL: "https://project.supabase.co/",
    EDITORIAL_CRON_SECRET: CRON_SECRET,
    EDITORIAL_WORKER_URL: "https://worker.test/shared",
  });
  assertEquals(resolved.renderSecret, "");
  assertEquals(resolved.serviceSecret, "");
  assertEquals(resolved.generationWorkerUrl, "https://worker.test/shared");
  assertEquals(resolved.renderWorkerUrl, "https://worker.test/shared");
  assertEquals(
    resolved.publisherUrl,
    "https://project.supabase.co/functions/v1/editorial-publisher",
  );
});

Deno.test("explicit web worker URL is preferred while legacy shared worker URL remains compatible", () => {
  const explicit = resolveDispatcherConfig({
    EDITORIAL_WEB_WORKER_URL: "https://worker.test/explicit-shared",
    EDITORIAL_WORKER_URL: "https://worker.test/legacy-shared",
  });
  assertEquals(explicit.generationWorkerUrl, "https://worker.test/explicit-shared");
  assertEquals(explicit.renderWorkerUrl, "https://worker.test/explicit-shared");

  const legacy = resolveDispatcherConfig({
    EDITORIAL_WORKER_URL: "https://worker.test/legacy-shared",
    EDITORIAL_RENDER_WORKER_URL: "https://worker.test/render-only",
  });
  assertEquals(legacy.generationWorkerUrl, "https://worker.test/legacy-shared");
  assertEquals(legacy.renderWorkerUrl, "https://worker.test/render-only");
});

Deno.test("durable background dispatch keeps the worker timeout independent from the response budget", () => {
  assertEquals(dispatchTimeoutMs(true, 125_000, 550), 125_000);
  assertEquals(dispatchTimeoutMs(false, 125_000, 1000), 800);
});

Deno.test("dispatcher configuration fails when the service secret is absent", async () => {
  const supabase = new FakeSupabase([job()]);
  const response = await handleDispatcherRequest(
    request(),
    deps(supabase, { serviceSecret: "" }),
  );
  assertEquals(response.status, 503);
  const body = await response.json() as Record<string, unknown>;
  assertEquals(errorCode(body), "not_configured");
  assertEquals(supabase.rpcNames.length, 0);
});

Deno.test("dispatcher configuration fails when the render secret is absent even though cron exists", async () => {
  const supabase = new FakeSupabase([job("render")]);
  const response = await handleDispatcherRequest(
    request(),
    deps(supabase, { renderSecret: "" }),
  );
  assertEquals(response.status, 503);
  const body = await response.json() as Record<string, unknown>;
  assertEquals(errorCode(body), "not_configured");
  assertEquals(supabase.rpcNames.length, 0);
});

Deno.test("publisher dispatch returns accepted quickly and uses only the service secret", async () => {
  const supabase = new FakeSupabase([job("publish")]);
  let finishFetch: ((response: Response) => void) | undefined;
  const calls: { url: string; init: RequestInit }[] = [];
  const background: Promise<unknown>[] = [];
  const response = await handleDispatcherRequest(
    request(),
    deps(supabase, {
      fetcher: (url, init) => {
        calls.push({ url, init });
        return new Promise<Response>((resolve) => {
          finishFetch = resolve;
        });
      },
      waitUntil: (promise) => {
        background.push(promise);
      },
    }),
  );

  assertEquals(response.status, 202);
  assertEquals(calls.length, 1);
  assertEquals(calls[0].url, "https://functions.test/editorial-publisher");
  const headers = calls[0].init.headers as Record<string, string>;
  assertEquals(headers["x-editorial-service-secret"], SERVICE_SECRET);
  assertEquals(headers["x-cron-secret"], undefined);
  const body = await response.json() as {
    data: { accepted: number; results: { outcome: string; code: string }[] };
  };
  assertEquals(body.data.accepted, 1);
  assertEquals(body.data.results[0].outcome, "accepted");
  assertEquals(body.data.results[0].code, "dispatch_accepted");

  assert(finishFetch, "worker fetch should have started before the response");
  finishFetch(new Response(null, { status: 200 }));
  assertEquals(background.length, 1);
  await background[0];
});

Deno.test("generation dispatch uses the render secret and never substitutes the cron secret", async () => {
  const supabase = new FakeSupabase([job("generate")]);
  const calls: { init: RequestInit }[] = [];
  const background: Promise<unknown>[] = [];
  const response = await handleDispatcherRequest(
    request(),
    deps(supabase, {
      fetcher: (_url, init) => {
        calls.push({ init });
        return Promise.resolve(new Response(null, { status: 200 }));
      },
      waitUntil: (promise) => {
        background.push(promise);
      },
    }),
  );

  assertEquals(response.status, 202);
  const headers = calls[0].init.headers as Record<string, string>;
  assertEquals(headers["x-editorial-render-secret"], RENDER_SECRET);
  assertEquals(headers["x-cron-secret"], undefined);
  assertEquals(background.length, 1);
  await background[0];
});

Deno.test("ingest and plan dispatch route to the generation worker", async () => {
  for (const type of ["ingest", "plan"]) {
    const supabase = new FakeSupabase([job(type)]);
    const calls: { url: string; init: RequestInit }[] = [];
    const background: Promise<unknown>[] = [];
    const response = await handleDispatcherRequest(
      request(),
      deps(supabase, {
        fetcher: (url, init) => {
          calls.push({ url, init });
          return Promise.resolve(new Response(null, { status: 200 }));
        },
        waitUntil: (promise) => {
          background.push(promise);
        },
      }),
    );

    assertEquals(response.status, 202);
    assertEquals(calls[0].url, "https://worker.test/generate");
    const headers = calls[0].init.headers as Record<string, string>;
    assertEquals(headers["x-editorial-render-secret"], RENDER_SECRET);
    assertEquals(background.length, 1);
    await background[0];
  }
});

Deno.test("a fetch that rejects before the worker starts completes the job as retryable instead of leaving it claimed", async () => {
  const supabase = new FakeSupabase([job("publish")]);
  const background: Promise<unknown>[] = [];
  const response = await handleDispatcherRequest(
    request(),
    deps(supabase, {
      fetcher: () => Promise.reject(new Error("synthetic connection failure")),
      waitUntil: (promise) => {
        background.push(promise);
      },
    }),
  );

  assertEquals(response.status, 202);
  assertEquals(background.length, 1);
  await background[0];
  assertEquals(supabase.completions.length, 1);
  assertEquals(supabase.completions[0].p_status, "failed");
  assertEquals(supabase.completions[0].p_error, "publisher_unreachable");
  assertEquals(supabase.completions[0].p_attempts, 1);
  assert(typeof supabase.completions[0].p_next_run_at === "string");
});
