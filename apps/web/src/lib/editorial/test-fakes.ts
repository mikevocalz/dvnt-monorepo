import type {
  EditorialStore,
  EditorialJobRow,
  EditorialAccountRow,
  EditorialContentRow,
  EditorialMemoryRow,
  EditorialSourceItemRow,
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
  completedJobs: { jobId: string; outcome: string; error?: string }[];
  audits: Record<string, unknown>[];
  insertedContents: Record<string, unknown>[];
  updatedContents: { id: string; patch: Record<string, unknown> }[];
  insertedJobs: Record<string, unknown>[];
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

export function createFakeStore(seed: {
  jobs?: EditorialJobRow[];
  accounts?: EditorialAccountRow[];
  contents?: EditorialContentRow[];
  memoryRows?: EditorialMemoryRow[];
  sourceItems?: EditorialSourceItemRow[];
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
    completedJobs: [],
    audits: [],
    insertedContents: [],
    updatedContents: [],
    insertedJobs: [],
  };
  let contentCounter = 0;
  let assetCounter = 0;

  const store: EditorialStore = {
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
    async listMemory() {
      return state.memoryRows;
    },
    async writeMemory(row) {
      state.memory.push(row);
    },
    async listRecentSourceItems() {
      return state.sourceItems;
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
