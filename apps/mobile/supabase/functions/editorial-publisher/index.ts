/**
 * editorial-publisher Edge Function
 *
 * Server-only publisher for one claimed editorial job. It uses the service
 * role because editorial jobs have no BetterAuth member session. Publication
 * still uses the same write-path seam as create-post: the SQL RPC
 * create_post_idempotent and payload shape at
 * apps/mobile/supabase/functions/create-post/index.ts:281-300.
 */

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  CreatePostRpcInput,
  EditorialRow,
  EditorialStore,
  handlePublisherRequest,
  PublishLogInsert,
} from "./editorial-core.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") || "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const CRON_SECRET = Deno.env.get("EDITORIAL_CRON_SECRET") || "";
const SERVICE_SECRET = Deno.env.get("EDITORIAL_SERVICE_SECRET") || undefined;

type QueryResult = {
  data: unknown;
  error: { message?: string; code?: string } | null;
};

type TableQuery = {
  select(columns?: string): TableQuery;
  eq(column: string, value: unknown): TableQuery;
  in(column: string, values: unknown[]): TableQuery;
  order(column: string, options?: Record<string, unknown>): TableQuery;
  limit(count: number): TableQuery;
  update(value: Record<string, unknown>): TableQuery;
  insert(value: unknown): Promise<QueryResult>;
  upsert(value: unknown, options?: Record<string, unknown>): Promise<QueryResult>;
  maybeSingle(): Promise<QueryResult>;
  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2>;
};

type SupabaseLike = {
  from(table: string): TableQuery;
  rpc(name: string, args?: Record<string, unknown>): Promise<QueryResult>;
};

function requireData(result: QueryResult): unknown {
  if (result.error) throw new Error(result.error.message || "database operation failed");
  return result.data;
}

function rowOrNull(result: QueryResult): EditorialRow | null {
  const data = requireData(result);
  return typeof data === "object" && data !== null && !Array.isArray(data)
    ? data as EditorialRow
    : null;
}

function rowsOrEmpty(result: QueryResult): EditorialRow[] {
  const data = requireData(result);
  return Array.isArray(data)
    ? data.filter((row): row is EditorialRow => typeof row === "object" && row !== null)
    : [];
}

function makeEditorialStore(supabase: SupabaseLike): EditorialStore {
  return {
    async readSystemSettings() {
      const result = await supabase
        .from("editorial_system_settings")
        .select("singleton_key, emergency_stop, production_publishing_enabled")
        .eq("singleton_key", "global")
        .maybeSingle();
      return rowOrNull(result);
    },

    async readJob(jobId) {
      const result = await supabase.from("editorial_jobs").select("*").eq("id", jobId).maybeSingle();
      return rowOrNull(result);
    },

    async readContent(contentId) {
      const result = await supabase.from("editorial_content").select("*").eq("id", contentId).maybeSingle();
      return rowOrNull(result);
    },

    async readAccount(accountId) {
      const result = await supabase.from("editorial_accounts").select("*").eq("id", accountId).maybeSingle();
      return rowOrNull(result);
    },

    async readMediaAssets(contentId) {
      const result = await supabase
        .from("editorial_media_assets")
        .select("id, account_id, content_id, kind, url, thumbnail_url, mime_type, live_photo_video_url, licence, reuse_allowed, status")
        .eq("content_id", contentId)
        .in("status", ["approved", "used"]);
      return rowsOrEmpty(result);
    },

    async readBudgetHardStop(accountId) {
      const result = await supabase.rpc("editorial_budget_hard_stop", { p_account_id: accountId });
      if (result.error) {
        console.error("[editorial-publisher] budget hard stop check failed");
        return true;
      }
      return result.data === true;
    },

    async readLatestApproval(contentId, accountId) {
      const result = await supabase
        .from("editorial_approvals")
        .select("id, content_id, account_id, action, to_status, created_at")
        .eq("content_id", contentId)
        .eq("account_id", accountId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      return rowOrNull(result);
    },

    async readPublishLog(jobId, operationKey) {
      const result = await supabase
        .from("editorial_publish_logs")
        .select("post_id")
        .eq("job_id", jobId)
        .eq("operation_key", operationKey)
        .maybeSingle();
      return rowOrNull(result);
    },

    async createPostIdempotent(input: CreatePostRpcInput) {
      const result = await supabase.rpc("create_post_idempotent", {
        p_author_id: input.authorId,
        p_operation_id: input.operationId,
        p_payload: input.payload,
      });
      const data = requireData(result);
      if (Array.isArray(data)) {
        const first = data[0];
        return typeof first === "object" && first !== null ? first as EditorialRow : null;
      }
      return typeof data === "object" && data !== null ? data as EditorialRow : null;
    },

    async insertPublishLog(row: PublishLogInsert) {
      const result = await supabase.from("editorial_publish_logs").upsert(row, {
        onConflict: "operation_key",
      });
      requireData(result);
    },

    async markContentReview(contentId) {
      const result = await supabase
        .from("editorial_content")
        .update({ status: "review" })
        .eq("id", contentId);
      requireData(result);
    },

    async completeJob(input) {
      const result = await supabase.rpc("editorial_complete_job", {
        p_job_id: input.jobId,
        p_status: input.status,
        p_post_id: input.postId,
        p_error: input.error,
        p_attempts: input.attempts,
        p_next_run_at: input.nextRunAt,
        p_backoff: input.backoff,
      });
      requireData(result);
    },
  };
}

function envFlag(name: string): boolean {
  return (Deno.env.get(name) || "").trim().toLowerCase() === "true";
}

Deno.serve(async (req: Request) => {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return new Response(
      JSON.stringify({ ok: false, error: { code: "not_configured", message: "Server configuration error" } }),
      { status: 503, headers: { "Content-Type": "application/json" } },
    );
  }

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}` } },
  }) as unknown as SupabaseLike;

  return await handlePublisherRequest(req, {
    cronSecret: CRON_SECRET,
    serviceSecret: SERVICE_SECRET,
    store: makeEditorialStore(supabase),
    emergencyStop: envFlag("EDITORIAL_EMERGENCY_STOP"),
    budgetHardStop: envFlag("EDITORIAL_BUDGET_HARD_STOP"),
  });
});
