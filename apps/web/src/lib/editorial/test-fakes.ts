import type {
  EditorialStore,
  EditorialJobRow,
  EditorialAccountRow,
  EditorialContentRow,
  EditorialMemoryRow,
  EditorialSourceItemRow,
  EditorialSystemSettingsRow,
  EditorialScheduleRow,
  EditorialSourceRow,
} from "./server-supabase.ts";

export interface FakeStoreState {
  jobs: EditorialJobRow[];
  accounts: EditorialAccountRow[];
  contents: EditorialContentRow[];
  mediaAssets: Record<string, unknown>[];
  aiUsage: Record<string, unknown>[];
  horoscopes: Record<string, unknown>[];
  memory: Record<string, unknown>[];
  memoryRows: EditorialMemoryRow[];
  sourceItems: EditorialSourceItemRow[];
  sources: EditorialSourceRow[];
  schedules: EditorialScheduleRow[];
  upsertedSourceItems: Record<string, unknown>[];
  contentSources: Record<string, unknown>[];
  completedJobs: { jobId: string; outcome: string; error?: string }[];
  audits: Record<string, unknown>[];
  insertedContents: Record<string, unknown>[];
  updatedContents: { id: string; patch: Record<string, unknown> }[];
  insertedJobs: Record<string, unknown>[];
  systemSettings: EditorialSystemSettingsRow | undefined;
  systemSettingsReads: number;
}

export function makeJobRow(overrides: Partial<EditorialJobRow> = {}): EditorialJobRow {
  return {
    id: "job-1",
    account_id: "acct-row-1",
    content_id: "content-1",
    job_type: "render",
    status: "claimed",
    publish_at: new Date().toISOString(),
    expires_at: null,
    idempotency_key: "idem-key-123456",
    attempts: 1,
    max_attempts: 3,
    payload: {},
    input: {},
    ...overrides,
  };
}

export function makeAccountRow(overrides: Partial<EditorialAccountRow> = {}): EditorialAccountRow {
  return {
    id: "acct-row-1",
    user_id: 4242,
    handle: "@dvntcosmic",
    slug: "dvntcosmic",
    display_name: "DVNT Cosmic",
    status: "active",
    approval_mode: "auto_after_validation",
    production_publish_enabled: false,
    cadence: {},
    config: {},
    metadata: {},
    ...overrides,
  };
}

export function makeContentRow(overrides: Partial<EditorialContentRow> = {}): EditorialContentRow {
  return {
    id: "content-1",
    account_id: "acct-row-1",
    editorial_date: "2026-11-29",
    sign: null,
    kind: "horoscope",
    title: "The sky is flirting",
    body: "body",
    summary: "summary",
    status: "approved",
    source_policy: "entertainment",
    approval_required: false,
    publish_at: null,
    render_state: "pending",
    metadata: {},
    ...overrides,
  };
}

export function makeSourceRow(overrides: Partial<EditorialSourceRow> = {}): EditorialSourceRow {
  return {
    id: "source-row-1",
    key: "publisher-rss",
    provider: "Publisher RSS feeds",
    category: "news",
    role: "primary",
    state: "configured",
    endpoint_url: "https://example.com/rss",
    terms_url: "https://example.com/terms",
    reuse_policy: "Headline, link and summary only",
    attribution_required: true,
    verbatim_allowed: false,
    requires_api_key: false,
    enabled: true,
    config: {},
    ...overrides,
  };
}

export function makeScheduleRow(overrides: Partial<EditorialScheduleRow> = {}): EditorialScheduleRow {
  return {
    id: "schedule-1",
    account_id: "acct-row-1",
    name: "launch-cadence",
    status: "active",
    timezone: "America/New_York",
    cadence: { type: "fixed_time", time: "09:00" },
    days_of_week: [1, 2, 3, 4, 5, 6, 7],
    max_posts_per_day: 1,
    valid_from: "2026-01-01T00:00:00.000Z",
    valid_until: null,
    ...overrides,
  };
}

export function createFakeStore(seed: {
  jobs?: EditorialJobRow[];
  accounts?: EditorialAccountRow[];
  contents?: EditorialContentRow[];
  memoryRows?: EditorialMemoryRow[];
  sourceItems?: EditorialSourceItemRow[];
  sources?: EditorialSourceRow[];
  schedules?: EditorialScheduleRow[];
  systemSettings?: EditorialSystemSettingsRow | null;
} = {}): { store: EditorialStore; state: FakeStoreState } {
  const state: FakeStoreState = {
    jobs: [...(seed.jobs ?? [])],
    accounts: [...(seed.accounts ?? [])],
    contents: [...(seed.contents ?? [])],
    mediaAssets: [],
    aiUsage: [],
    horoscopes: [],
    memory: [],
    memoryRows: [...(seed.memoryRows ?? [])],
    sourceItems: [...(seed.sourceItems ?? [])],
    sources: [...(seed.sources ?? [])],
    schedules: [...(seed.schedules ?? [])],
    upsertedSourceItems: [],
    contentSources: [],
    completedJobs: [],
    audits: [],
    insertedContents: [],
    updatedContents: [],
    insertedJobs: [],
    systemSettings: seed.systemSettings === null
      ? undefined
      : seed.systemSettings ?? {
          singleton_key: "global",
          emergency_stop: false,
          production_publishing_enabled: false,
          paid_generation_enabled: true,
        },
    systemSettingsReads: 0,
  };
  let contentCounter = 0;
  let assetCounter = 0;
  let sourceItemCounter = 0;

  const store: EditorialStore = {
    async getSystemSettings() {
      state.systemSettingsReads += 1;
      return state.systemSettings;
    },
    async getJob(jobId) {
      return state.jobs.find((job) => job.id === jobId);
    },
    async completeJob(jobId, outcome, error) {
      state.completedJobs.push({ jobId, outcome, error });
    },
    async markJobRunning() {},
    async getAccount(accountId) {
      return state.accounts.find((account) => account.id === accountId);
    },
    async getContent(contentId) {
      return state.contents.find((content) => content.id === contentId);
    },
    async insertContent(row) {
      contentCounter += 1;
      const id = `inserted-content-${contentCounter}`;
      state.insertedContents.push(row);
      state.contents.push({
        id,
        account_id: String(row.account_id ?? ""),
        editorial_date: String(row.editorial_date ?? ""),
        sign: (row.sign as string | null) ?? null,
        kind: String(row.kind ?? ""),
        title: (row.title as string | null) ?? null,
        body: String(row.body ?? ""),
        summary: (row.summary as string | null) ?? null,
        status: String(row.status ?? ""),
        source_policy: String(row.source_policy ?? ""),
        approval_required: row.approval_required === true,
        publish_at: (row.publish_at as string | null) ?? null,
        render_state: String(row.render_state ?? "pending"),
        generation_operation_key: (row.generation_operation_key as string | null) ?? null,
        metadata: (row.metadata as Record<string, unknown>) ?? {},
      });
      return id;
    },
    async updateContent(contentId, patch) {
      state.updatedContents.push({ id: contentId, patch });
      const row = state.contents.find((content) => content.id === contentId);
      if (row) Object.assign(row, patch);
    },
    async insertMediaAsset(row) {
      assetCounter += 1;
      state.mediaAssets.push(row);
      return `asset-${assetCounter}`;
    },
    async insertAiUsage(row) {
      state.aiUsage.push(row);
    },
    async upsertHoroscope(row) {
      state.horoscopes.push(row);
    },
    async findContentByDateSign(accountId, editorialDate, sign) {
      const found = state.contents.find((content) => content.account_id === accountId
        && content.editorial_date === editorialDate
        && content.sign === sign);
      return found?.id;
    },
    async findContentByGenerationKey(accountId, generationIdempotencyKey) {
      const found = state.contents.find((content) => content.account_id === accountId
        && content.generation_operation_key === generationIdempotencyKey)
        ?? state.contents.find((content) => content.account_id === accountId
          && content.metadata.generationIdempotencyKey === generationIdempotencyKey);
      return found?.id;
    },
    async listMemory() {
      return state.memoryRows;
    },
    async writeMemory(row) {
      state.memory.push(row);
    },
    async listRecentSourceItems() {
      return state.sourceItems;
    },
    async getEditorialSourceByKey(key) {
      return state.sources.find((source) => source.key === key);
    },
    async getEditorialSourceById(id) {
      return state.sources.find((source) => source.id === id);
    },
    async upsertSourceItem(row) {
      state.upsertedSourceItems.push(row);
      const externalId = typeof row.external_id === "string" ? row.external_id : null;
      const url = typeof row.url === "string" ? row.url : null;
      const existing = state.sourceItems.find((item) => item.source_id === row.source_id
        && ((externalId !== null && item.external_id === externalId) || (url !== null && item.url === url)));
      if (existing) {
        Object.assign(existing, row);
        return { id: existing.id, inserted: false };
      }
      sourceItemCounter += 1;
      const id = `source-item-${sourceItemCounter}`;
      state.sourceItems.push({
        id,
        source_id: String(row.source_id ?? ""),
        external_id: externalId,
        url,
        title: (row.title as string | null) ?? null,
        author: (row.author as string | null) ?? null,
        publisher: (row.publisher as string | null) ?? null,
        published_at: (row.published_at as string | null) ?? null,
        fetched_at: String(row.fetched_at ?? new Date().toISOString()),
        summary: (row.summary as string | null) ?? null,
        raw: (row.raw as Record<string, unknown>) ?? {},
        rights: (row.rights as Record<string, unknown>) ?? {},
        content_hash: (row.content_hash as string | null) ?? null,
        status: String(row.status ?? "discovered"),
      });
      return { id, inserted: true };
    },
    async listActiveSchedules() {
      return state.schedules.filter((schedule) => schedule.status === "active");
    },
    async listAccounts() {
      return state.accounts;
    },
    async insertContentSource(row) {
      const duplicate = state.contentSources.some((link) => link.content_id === row.content_id
        && link.source_item_id === row.source_item_id
        && link.usage_type === row.usage_type);
      if (!duplicate) state.contentSources.push(row);
    },
    async insertAudit(row) {
      state.audits.push(row);
    },
    async insertJob(row) {
      const key = typeof row.idempotency_key === "string" ? row.idempotency_key : "";
      const duplicate = state.insertedJobs.some((job) => job.idempotency_key === key)
        || state.jobs.some((job) => job.idempotency_key === key);
      if (duplicate) return { inserted: false };
      state.insertedJobs.push(row);
      return { inserted: true };
    },
  };

  return { store, state };
}
