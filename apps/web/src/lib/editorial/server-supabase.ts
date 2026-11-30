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
  timezone?: string;
  max_posts_per_day?: number;
  auto_publish?: boolean;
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
  schedule_id?: string | null;
  run_at?: string | null;
  fresh_until?: string | null;
}

export interface EditorialScheduleRow {
  id: string;
  account_id: string;
  name: string;
  status: string;
  timezone: string;
  cadence: Record<string, unknown>;
  days_of_week: number[] | null;
  max_posts_per_day: number;
  valid_from: string;
  valid_until: string | null;
}

export interface EditorialSourceRow {
  id: string;
  key: string;
  provider: string;
  category: string;
  role: string;
  state: string;
  endpoint_url: string | null;
  terms_url: string | null;
  reuse_policy: string;
  attribution_required: boolean;
  verbatim_allowed: boolean;
  requires_api_key: boolean;
  enabled: boolean;
  config: Record<string, unknown>;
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
  generation_operation_key?: string | null;
  metadata: Record<string, unknown>;
}

export interface EditorialSourceItemRow {
  id: string;
  source_id: string;
  external_id?: string | null;
  url: string | null;
  title: string | null;
  author: string | null;
  publisher: string | null;
  published_at: string | null;
  fetched_at: string;
  summary: string | null;
  raw: Record<string, unknown>;
  rights: Record<string, unknown>;
  content_hash?: string | null;
  status: string;
}

export interface EditorialMemoryRow {
  account_id: string;
  memory_kind: string;
  key: string;
  value: Record<string, unknown>;
  status: string;
}

export interface EditorialSystemSettingsRow {
  singleton_key: "global";
  emergency_stop: boolean;
  production_publishing_enabled: boolean;
  paid_generation_enabled: boolean;
}

// The persistence surface the worker and renderer need. Implemented over
// Supabase here, fakeable in tests.
export interface EditorialStore {
  getSystemSettings(): Promise<EditorialSystemSettingsRow | undefined>;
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
  findContentByGenerationKey(accountId: string, generationIdempotencyKey: string): Promise<string | undefined>;
  listMemory(accountId: string): Promise<readonly EditorialMemoryRow[]>;
  writeMemory(row: Record<string, unknown>): Promise<void>;
  listRecentSourceItems(limit: number): Promise<readonly EditorialSourceItemRow[]>;
  getEditorialSourceByKey(key: string): Promise<EditorialSourceRow | undefined>;
  getEditorialSourceById(id: string): Promise<EditorialSourceRow | undefined>;
  upsertSourceItem(row: Record<string, unknown>): Promise<{ id: string; inserted: boolean }>;
  listActiveSchedules(): Promise<readonly EditorialScheduleRow[]>;
  listAccounts(): Promise<readonly EditorialAccountRow[]>;
  insertContentSource(row: Record<string, unknown>): Promise<void>;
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

function normalizeSourceRow(row: unknown): EditorialSourceRow {
  const record = asRecord(row);
  return { ...record, config: asRecord(record.config) } as unknown as EditorialSourceRow;
}

function normalizeScheduleRow(row: unknown): EditorialScheduleRow {
  const record = asRecord(row);
  return { ...record, cadence: asRecord(record.cadence) } as unknown as EditorialScheduleRow;
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

export function createSupabaseEditorialStore(client: SupabaseClient): EditorialStore {
  const findContentIdByGenerationKey = async (
    accountId: string,
    generationIdempotencyKey: string,
  ): Promise<string | undefined> => {
    const keyed = await client
      .from("editorial_content")
      .select("id")
      .eq("account_id", accountId)
      .eq("generation_operation_key", generationIdempotencyKey)
      .order("created_at", { ascending: true })
      .limit(1);
    if (keyed.error) throw new Error(`editorial_content generation-operation lookup failed: ${keyed.error.message}`);
    if (keyed.data?.[0]) return String((keyed.data[0] as { id: string }).id);

    // Rows written before generation_operation_key existed only carry the key
    // in metadata. They remain readable for retry convergence but are not
    // backfilled by the additive migration.
    const legacy = await client
      .from("editorial_content")
      .select("id")
      .eq("account_id", accountId)
      .eq("metadata->>generationIdempotencyKey", generationIdempotencyKey)
      .order("created_at", { ascending: true })
      .limit(1);
    if (legacy.error) throw new Error(`editorial_content generation-key lookup failed: ${legacy.error.message}`);
    return legacy.data?.[0] ? String((legacy.data[0] as { id: string }).id) : undefined;
  };

  return {
    async getSystemSettings() {
      const { data, error } = await client
        .from("editorial_system_settings")
        .select("singleton_key,emergency_stop,production_publishing_enabled,paid_generation_enabled")
        .eq("singleton_key", "global")
        .maybeSingle();
      if (error) throw new Error(`editorial_system_settings read failed: ${error.message}`);
      if (!data) return undefined;
      const row = data as Record<string, unknown>;
      return {
        singleton_key: "global",
        emergency_stop: row.emergency_stop === true,
        production_publishing_enabled: row.production_publishing_enabled === true,
        paid_generation_enabled: row.paid_generation_enabled === true,
      };
    },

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
      if (!error) return String((data as { id: string }).id);

      const generationOperationKey = nullableText(row.generation_operation_key);
      const accountId = nullableText(row.account_id);
      if (error.code === "23505" && generationOperationKey && accountId) {
        const existingId = await findContentIdByGenerationKey(accountId, generationOperationKey);
        if (existingId) return existingId;
      }
      throw new Error(`editorial_content insert failed: ${error.message}`);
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

    async findContentByGenerationKey(accountId, generationIdempotencyKey) {
      return await findContentIdByGenerationKey(accountId, generationIdempotencyKey);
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
        .select("id,source_id,external_id,url,title,author,publisher,published_at,fetched_at,summary,raw,rights,content_hash,status")
        .eq("status", "verified")
        .order("published_at", { ascending: false, nullsFirst: false })
        .limit(limit);
      if (error) throw new Error(`editorial_source_items read failed: ${error.message}`);
      return (data ?? []).map((row) => {
        const record = row as Record<string, unknown>;
        return { ...record, raw: asRecord(record.raw), rights: asRecord(record.rights) } as unknown as EditorialSourceItemRow;
      });
    },

    async getEditorialSourceByKey(key) {
      const { data, error } = await client.from("editorial_sources").select("*").eq("key", key).maybeSingle();
      if (error) throw new Error(`editorial_sources key lookup failed: ${error.message}`);
      return data ? normalizeSourceRow(data) : undefined;
    },

    async getEditorialSourceById(id) {
      const { data, error } = await client.from("editorial_sources").select("*").eq("id", id).maybeSingle();
      if (error) throw new Error(`editorial_sources id lookup failed: ${error.message}`);
      return data ? normalizeSourceRow(data) : undefined;
    },

    async upsertSourceItem(row) {
      const sourceId = String(row.source_id ?? "");
      const externalId = nullableText(row.external_id);
      const url = nullableText(row.url);
      if (!sourceId) throw new Error("editorial_source_items upsert requires source_id");

      const findExisting = async (): Promise<string | undefined> => {
        if (externalId) {
          const { data, error } = await client
            .from("editorial_source_items")
            .select("id")
            .eq("source_id", sourceId)
            .eq("external_id", externalId)
            .maybeSingle();
          if (error) throw new Error(`editorial_source_items external-id lookup failed: ${error.message}`);
          if (data) return String((data as { id: string }).id);
        }
        if (url) {
          const { data, error } = await client
            .from("editorial_source_items")
            .select("id")
            .eq("source_id", sourceId)
            .eq("url", url)
            .maybeSingle();
          if (error) throw new Error(`editorial_source_items url lookup failed: ${error.message}`);
          if (data) return String((data as { id: string }).id);
        }
        return undefined;
      };

      const existingId = await findExisting();
      if (existingId) {
        const { error } = await client.from("editorial_source_items").update(row).eq("id", existingId);
        if (error) throw new Error(`editorial_source_items update failed: ${error.message}`);
        return { id: existingId, inserted: false };
      }

      const { data, error } = await client.from("editorial_source_items").insert(row).select("id").single();
      if (!error) return { id: String((data as { id: string }).id), inserted: true };
      if (error.code !== "23505") throw new Error(`editorial_source_items insert failed: ${error.message}`);

      // A concurrent ingestion can win the unique-index race. Re-read through
      // the same deterministic identity and converge on an update.
      const racedId = await findExisting();
      if (!racedId) throw new Error(`editorial_source_items insert conflicted but no identity row was readable: ${error.message}`);
      const { error: updateError } = await client.from("editorial_source_items").update(row).eq("id", racedId);
      if (updateError) throw new Error(`editorial_source_items conflict update failed: ${updateError.message}`);
      return { id: racedId, inserted: false };
    },

    async listActiveSchedules() {
      const { data, error } = await client
        .from("editorial_schedules")
        .select("id,account_id,name,status,timezone,cadence,days_of_week,max_posts_per_day,valid_from,valid_until")
        .eq("status", "active");
      if (error) throw new Error(`editorial_schedules read failed: ${error.message}`);
      return (data ?? []).map(normalizeScheduleRow);
    },

    async listAccounts() {
      const { data, error } = await client.from("editorial_accounts").select("*");
      if (error) throw new Error(`editorial_accounts list failed: ${error.message}`);
      return (data ?? []).map((row) => {
        const record = row as Record<string, unknown>;
        return { ...record, config: asRecord(record.config), metadata: asRecord(record.metadata), cadence: asRecord(record.cadence) } as unknown as EditorialAccountRow;
      });
    },

    async insertContentSource(row) {
      const { error } = await client
        .from("editorial_content_sources")
        .upsert(row, { onConflict: "content_id,source_item_id,usage_type" });
      if (error) throw new Error(`editorial_content_sources upsert failed: ${error.message}`);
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
