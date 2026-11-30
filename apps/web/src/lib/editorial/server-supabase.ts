import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface EditorialAccountRow {
  id: string;
  user_id: number;
  handle: string;
  slug: string;
  display_name: string;
  status: "paused" | "active" | "suspended";
  approval_mode: string;
  production_publish_enabled: boolean;
  cadence: Record<string, unknown>;
  config: Record<string, unknown>;
  metadata: Record<string, unknown>;
}

export interface EditorialJobRow {
  id: string;
  account_id: string;
  content_id: string | null;
  job_type: string;
  status: string;
  publish_at: string;
  expires_at: string | null;
  idempotency_key: string;
  attempts: number;
  max_attempts: number;
  payload: Record<string, unknown>;
  input: Record<string, unknown>;
}

export interface EditorialContentRow {
  id: string;
  account_id: string;
  editorial_date: string;
  sign: string | null;
  kind: string;
  title: string | null;
  body: string;
  summary: string | null;
  status: string;
  source_policy: string;
  approval_required: boolean;
  publish_at: string | null;
  render_state: string;
  metadata: Record<string, unknown>;
}

export interface EditorialSourceItemRow {
  id: string;
  source_id: string;
  url: string | null;
  title: string | null;
  author: string | null;
  publisher: string | null;
  published_at: string | null;
  fetched_at: string;
  summary: string | null;
  raw: Record<string, unknown>;
  rights: Record<string, unknown>;
  status: string;
}

export interface EditorialMemoryRow {
  account_id: string;
  memory_kind: string;
  key: string;
  value: Record<string, unknown>;
  status: string;
}

// The persistence surface the worker and renderer need. Implemented over
// Supabase here, fakeable in tests.
export interface EditorialStore {
  getJob(jobId: string): Promise<EditorialJobRow | undefined>;
  completeJob(jobId: string, outcome: "succeeded" | "failed" | "dead" | "cancelled", error?: string): Promise<void>;
  markJobRunning(jobId: string): Promise<void>;
  getAccount(accountId: string): Promise<EditorialAccountRow | undefined>;
  getContent(contentId: string): Promise<EditorialContentRow | undefined>;
  insertContent(row: Record<string, unknown>): Promise<string>;
  updateContent(contentId: string, patch: Record<string, unknown>): Promise<void>;
  insertMediaAsset(row: Record<string, unknown>): Promise<string>;
  insertAiUsage(row: Record<string, unknown>): Promise<void>;
  upsertHoroscope(row: Record<string, unknown>): Promise<void>;
  findContentByDateSign(accountId: string, editorialDate: string, sign: string): Promise<string | undefined>;
  listMemory(accountId: string): Promise<readonly EditorialMemoryRow[]>;
  writeMemory(row: Record<string, unknown>): Promise<void>;
  listRecentSourceItems(limit: number): Promise<readonly EditorialSourceItemRow[]>;
  insertAudit(row: Record<string, unknown>): Promise<void>;
  // Inserts one editorial_jobs row. Unique conflicts on idempotency_key are
  // idempotent no-ops reported as { inserted: false }; every other failure
  // throws.
  insertJob(row: Record<string, unknown>): Promise<{ inserted: boolean }>;
}

const BASE_BACKOFF_SECONDS = 60;
const MAX_BACKOFF_SECONDS = 1800;

export interface EditorialCompletionJobShape {
  id: string;
  attempts?: unknown;
  max_attempts?: unknown;
  job_type?: unknown;
}

function positiveInteger(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function buildEditorialCompletionArgs(
  job: EditorialCompletionJobShape,
  outcome: "succeeded" | "failed" | "dead" | "cancelled",
  error?: string,
  now: Date = new Date(),
): Record<string, unknown> {
  let status: "succeeded" | "failed" | "dead" | "cancelled" = outcome;
  let attempts: number | null = null;
  let nextRunAt: string | null = null;
  let backoff: Record<string, unknown> | null = null;

  if (outcome === "failed") {
    attempts = positiveInteger(job.attempts, 1);
    const maxAttempts = positiveInteger(job.max_attempts, 5);
    if (attempts >= maxAttempts) {
      status = "dead";
      attempts = null;
    } else {
      const delaySeconds = Math.min(BASE_BACKOFF_SECONDS * 2 ** Math.max(0, attempts - 1), MAX_BACKOFF_SECONDS);
      nextRunAt = new Date(now.getTime() + delaySeconds * 1000).toISOString();
      backoff = {
        attempt: attempts,
        maxAttempts,
        baseSeconds: BASE_BACKOFF_SECONDS,
        delaySeconds,
        calculatedAt: now.toISOString(),
      };
    }
  }

  return {
    p_job_id: job.id,
    p_status: status,
    p_post_id: null,
    p_error: error ?? null,
    p_attempts: attempts,
    p_next_run_at: nextRunAt,
    p_backoff: backoff,
  };
}

export function createEditorialServiceClient(env: Readonly<Record<string, string | undefined>>): SupabaseClient {
  const url = env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL ?? env.EXPO_PUBLIC_SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url) throw new Error("Supabase URL is not configured");
  if (!serviceKey) throw new Error("Supabase service role key is not configured");
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export function createSupabaseEditorialStore(client: SupabaseClient): EditorialStore {
  return {
    async getJob(jobId) {
      const { data, error } = await client.from("editorial_jobs").select("*").eq("id", jobId).maybeSingle();
      if (error) throw new Error(`editorial_jobs lookup failed: ${error.message}`);
      if (!data) return undefined;
      const row = data as Record<string, unknown>;
      return {
        ...row,
        payload: asRecord(row.payload),
        input: asRecord(row.input),
      } as unknown as EditorialJobRow;
    },

    async completeJob(jobId, outcome, error) {
      const { data: jobRow, error: jobError } = await client
        .from("editorial_jobs")
        .select("id,attempts,max_attempts,job_type")
        .eq("id", jobId)
        .maybeSingle();
      if (jobError) throw new Error(`editorial_jobs completion lookup failed: ${jobError.message}`);
      if (!jobRow) throw new Error("editorial job was not found for completion");
      const args = buildEditorialCompletionArgs(jobRow as EditorialCompletionJobShape, outcome, error);
      const { error: rpcError } = await client.rpc("editorial_complete_job", args);
      if (rpcError) throw new Error(`editorial_complete_job failed: ${rpcError.message}`);
    },

    async markJobRunning(jobId) {
      const { data, error } = await client
        .from("editorial_jobs")
        .update({ status: "running", started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString() })
        .eq("id", jobId)
        .in("status", ["claimed", "running"])
        .select("id");
      if (error) throw new Error(`editorial_jobs run mark failed: ${error.message}`);
      if (!data || data.length === 0) {
        throw new Error("editorial job could not be marked running from its current lease state");
      }
    },

    async getAccount(accountId) {
      const { data, error } = await client.from("editorial_accounts").select("*").eq("id", accountId).maybeSingle();
      if (error) throw new Error(`editorial_accounts lookup failed: ${error.message}`);
      if (!data) return undefined;
      const row = data as Record<string, unknown>;
      return { ...row, config: asRecord(row.config), metadata: asRecord(row.metadata), cadence: asRecord(row.cadence) } as unknown as EditorialAccountRow;
    },

    async getContent(contentId) {
      const { data, error } = await client.from("editorial_content").select("*").eq("id", contentId).maybeSingle();
      if (error) throw new Error(`editorial_content lookup failed: ${error.message}`);
      if (!data) return undefined;
      const row = data as Record<string, unknown>;
      return { ...row, metadata: asRecord(row.metadata) } as unknown as EditorialContentRow;
    },

    async insertContent(row) {
      const { data, error } = await client.from("editorial_content").insert(row).select("id").single();
      if (error) throw new Error(`editorial_content insert failed: ${error.message}`);
      return String((data as { id: string }).id);
    },

    async updateContent(contentId, patch) {
      const { error } = await client.from("editorial_content").update(patch).eq("id", contentId);
      if (error) throw new Error(`editorial_content update failed: ${error.message}`);
    },

    async insertMediaAsset(row) {
      const { data, error } = await client.from("editorial_media_assets").insert(row).select("id").single();
      if (error) throw new Error(`editorial_media_assets insert failed: ${error.message}`);
      return String((data as { id: string }).id);
    },

    async insertAiUsage(row) {
      const { error } = await client.from("editorial_ai_usage").insert(row);
      if (error) throw new Error(`editorial_ai_usage insert failed: ${error.message}`);
    },

    async upsertHoroscope(row) {
      const accountId = String(row.account_id ?? "");
      const editorialDate = String(row.editorial_date ?? "");
      const sign = String(row.sign ?? "");
      const { data: existing } = await client
        .from("editorial_daily_horoscopes")
        .select("id")
        .eq("account_id", accountId)
        .eq("editorial_date", editorialDate)
        .eq("sign", sign)
        .maybeSingle();
      if (existing) {
        const { error } = await client.from("editorial_daily_horoscopes").update(row).eq("id", (existing as { id: string }).id);
        if (error) throw new Error(`editorial_daily_horoscopes update failed: ${error.message}`);
      } else {
        const { error } = await client.from("editorial_daily_horoscopes").insert(row);
        if (error) throw new Error(`editorial_daily_horoscopes insert failed: ${error.message}`);
      }
    },

    async findContentByDateSign(accountId, editorialDate, sign) {
      const { data, error } = await client
        .from("editorial_content")
        .select("id")
        .eq("account_id", accountId)
        .eq("editorial_date", editorialDate)
        .eq("sign", sign)
        .maybeSingle();
      if (error) throw new Error(`editorial_content date-sign lookup failed: ${error.message}`);
      return data ? String((data as { id: string }).id) : undefined;
    },

    async listMemory(accountId) {
      const { data, error } = await client
        .from("editorial_account_memory")
        .select("account_id,memory_kind,key,value,status")
        .eq("account_id", accountId)
        .eq("status", "active")
        .limit(200);
      if (error) throw new Error(`editorial_account_memory read failed: ${error.message}`);
      return (data ?? []) as EditorialMemoryRow[];
    },

    async writeMemory(row) {
      const { error } = await client
        .from("editorial_account_memory")
        .upsert(row, { onConflict: "account_id,memory_kind,key" });
      if (error) throw new Error(`editorial_account_memory write failed: ${error.message}`);
    },

    async listRecentSourceItems(limit) {
      const { data, error } = await client
        .from("editorial_source_items")
        .select("id,source_id,url,title,author,publisher,published_at,fetched_at,summary,raw,rights,status")
        .eq("status", "verified")
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (error) throw new Error(`editorial_source_items read failed: ${error.message}`);
      return (data ?? []).map((row) => {
        const record = row as Record<string, unknown>;
        return { ...record, raw: asRecord(record.raw), rights: asRecord(record.rights) } as unknown as EditorialSourceItemRow;
      });
    },

    async insertAudit(row) {
      const { error } = await client.from("editorial_audit_log").insert(row);
      if (error) throw new Error(`editorial_audit_log insert failed: ${error.message}`);
    },

    async insertJob(row) {
      const { error } = await client.from("editorial_jobs").insert(row);
      if (!error) return { inserted: true };
      // 23505 is the Postgres unique-violation code. With deterministic
      // idempotency keys it means the chained job already exists, which is
      // the same end state the caller wants.
      if (error.code === "23505") return { inserted: false };
      throw new Error(`editorial_jobs insert failed: ${error.message}`);
    },
  };
}
