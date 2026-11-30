/**
 * editorial-dispatcher Edge Function
 *
 * Cron entrypoint for editorial generation and publication jobs. It expires
 * stale claims, claims at most three due jobs, then hands each job to exactly
 * one server-only unit of work. The dispatcher sends job identifiers only;
 * source payloads stay in the database and secrets stay out of logs.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  handleDispatcherRequest,
  resolveDispatcherConfig,
  type SupabaseLike,
} from "./dispatcher-core.ts";

const env = (name: string): string | undefined => Deno.env.get(name);
const CONFIG = resolveDispatcherConfig({
  SUPABASE_URL: env("SUPABASE_URL"),
  EDITORIAL_CRON_SECRET: env("EDITORIAL_CRON_SECRET"),
  EDITORIAL_SERVICE_SECRET: env("EDITORIAL_SERVICE_SECRET"),
  EDITORIAL_RENDER_SECRET: env("EDITORIAL_RENDER_SECRET"),
  EDITORIAL_WORKER_URL: env("EDITORIAL_WORKER_URL"),
  EDITORIAL_WEB_WORKER_URL: env("EDITORIAL_WEB_WORKER_URL"),
  EDITORIAL_GENERATION_WORKER_URL: env("EDITORIAL_GENERATION_WORKER_URL"),
  EDITORIAL_RENDER_WORKER_URL: env("EDITORIAL_RENDER_WORKER_URL"),
  EDITORIAL_PUBLISHER_URL: env("EDITORIAL_PUBLISHER_URL"),
});
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function positiveIntegerEnv(name: string, fallback: number): number {
  const parsed = Number(Deno.env.get(name) || "");
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return json({
      ok: false,
      error: { code: "not_configured", message: "Server configuration error" },
    }, 503);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  });
  const runtime = (globalThis as {
    EdgeRuntime?: { waitUntil?: (promise: Promise<unknown>) => void };
  }).EdgeRuntime;

  return await handleDispatcherRequest(req, {
    ...CONFIG,
    supabase: supabase as unknown as SupabaseLike,
    budgetMs: positiveIntegerEnv("EDITORIAL_DISPATCH_BUDGET_MS", 3500),
    unitTimeoutMs: positiveIntegerEnv("EDITORIAL_UNIT_TIMEOUT_MS", 125_000),
    waitUntil: typeof runtime?.waitUntil === "function"
      ? (promise) => {
        runtime.waitUntil?.(promise);
      }
      : undefined,
  });
});
