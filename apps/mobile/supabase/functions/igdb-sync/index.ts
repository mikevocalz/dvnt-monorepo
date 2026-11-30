/**
 * igdb-sync Edge Function
 *
 * Server-only production synchronization for IGDB standard API metadata.
 * Authentication is limited to x-cron-secret or x-editorial-service-secret.
 * Twitch credentials are used only server-side and are never returned in
 * responses or written to operational tables.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { captureEdge, withSentry } from "../_shared/sentry.ts";
import {
  handleIgdbSyncRequest,
  type IgdbStore,
  type QueryResult,
  resolveIgdbConfig,
  type Row,
} from "./igdb-core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CONFIG = resolveIgdbConfig({
  EDITORIAL_CRON_SECRET: Deno.env.get("EDITORIAL_CRON_SECRET"),
  EDITORIAL_SERVICE_SECRET: Deno.env.get("EDITORIAL_SERVICE_SECRET"),
  TWITCH_CLIENT_ID: Deno.env.get("TWITCH_CLIENT_ID"),
  TWITCH_CLIENT_SECRET: Deno.env.get("TWITCH_CLIENT_SECRET"),
  IGDB_CLIENT_ID: Deno.env.get("IGDB_CLIENT_ID"),
  IGDB_CLIENT_SECRET: Deno.env.get("IGDB_CLIENT_SECRET"),
  IGDB_DATA_DUMPS_ENABLED: Deno.env.get("IGDB_DATA_DUMPS_ENABLED"),
  IGDB_API_BASE_URL: Deno.env.get("IGDB_API_BASE_URL"),
  TWITCH_OAUTH_TOKEN_URL: Deno.env.get("TWITCH_OAUTH_TOKEN_URL"),
});

type TableQuery = {
  select(columns?: string): TableQuery;
  eq(column: string, value: unknown): TableQuery;
  in(column: string, values: unknown[]): TableQuery;
  insert(value: unknown): TableQuery | Promise<QueryResult>;
  update(value: Record<string, unknown>): TableQuery;
  delete(): TableQuery;
  upsert(
    value: unknown,
    options?: Record<string, unknown>,
  ): Promise<QueryResult>;
  maybeSingle(): Promise<QueryResult>;
  single(): Promise<QueryResult>;
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?:
      | ((value: QueryResult) => TResult1 | PromiseLike<TResult1>)
      | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
};

type SupabaseLike = {
  from(table: string): TableQuery;
  rpc(name: string, args?: Record<string, unknown>): Promise<QueryResult>;
};

function requireData(result: QueryResult): unknown {
  if (result.error) {
    throw new Error(result.error.message || "database operation failed");
  }
  return result.data;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeIgdbStore(supabase: SupabaseLike): IgdbStore {
  return {
    async insertSyncRun(row) {
      const query = supabase.from("igdb_sync_runs").insert(row) as TableQuery;
      const result = await query.select("id, started_at").single();
      const data = requireData(result);
      if (typeof data !== "object" || data === null) {
        throw new Error("sync run insert returned no row");
      }
      return data as Row;
    },

    async updateSyncRun(runId, patch) {
      const result = await supabase.from("igdb_sync_runs").update(patch).eq(
        "id",
        runId,
      );
      requireData(result);
    },

    async getEndpointState(endpoint) {
      const result = await supabase
        .from("igdb_endpoint_sync_state")
        .select("*")
        .eq("endpoint", endpoint)
        .maybeSingle();
      const data = requireData(result);
      return typeof data === "object" && data !== null && !Array.isArray(data)
        ? data as Row
        : null;
    },

    async upsertEndpointState(row) {
      const result = await supabase.from("igdb_endpoint_sync_state").upsert(
        row,
        { onConflict: "endpoint" },
      );
      requireData(result);
    },

    async insertEndpointHistory(row) {
      const result = await supabase.from("igdb_endpoint_sync_history").insert(
        row,
      );
      requireData(result);
    },

    async insertSyncEvent(row) {
      const result = await supabase.from("igdb_sync_events").insert(row);
      requireData(result);
    },

    async upsertRows(table, rows, conflictTarget) {
      if (!rows.length) return;
      const result = await supabase.from(table).upsert(rows, {
        onConflict: conflictTarget,
      });
      requireData(result);
    },

    async deleteRowsIn(table, column, values) {
      if (!values.length) return;
      const result = await supabase.from(table).delete().in(column, values);
      requireData(result);
    },

    async claimSyncLease(runId, endpoint, ttlSeconds) {
      const result = await supabase.rpc("igdb_claim_sync_lease", {
        p_run_id: runId,
        p_endpoint: endpoint,
        p_ttl_seconds: ttlSeconds,
      });
      return requireData(result) === true;
    },

    async releaseSyncLease(runId) {
      const result = await supabase.rpc("igdb_release_sync_lease", {
        p_run_id: runId,
      });
      requireData(result);
    },
  };
}

Deno.serve(withSentry("igdb-sync", async (req: Request) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return json({
      ok: false,
      error: { code: "not_configured", message: "Server configuration error" },
    }, 503);
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  }) as unknown as SupabaseLike;

  return await handleIgdbSyncRequest(req, {
    ...CONFIG,
    store: makeIgdbStore(supabase),
    captureError: async (error) => {
      await captureEdge(error, { function: "igdb-sync" });
    },
  });
}));
