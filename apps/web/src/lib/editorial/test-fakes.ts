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
      state.insertedContents.push(row);
      return `inserted-content-${contentCounter}`;
    },
    async updateContent(contentId, patch) {
      state.updatedContents.push({ id: contentId, patch });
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
    async findContentByDateSign() {
      return undefined;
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
  };

  return { store, state };
}
