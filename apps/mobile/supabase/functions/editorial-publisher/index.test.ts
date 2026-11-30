import { assert, assertEquals } from "jsr:@std/assert@1";
import {
  CompleteJobInput,
  CreatePostRpcInput,
  EditorialRow,
  EditorialStore,
  handlePublisherRequest,
  PublishLogInsert,
} from "./editorial-core.ts";

const SECRET = "test-editorial-secret";
const KEY = "editorial_test_key_001";
const NOW = new Date("2026-12-01T12:00:00.000Z");

class FakeEditorialStore implements EditorialStore {
  job: EditorialRow;
  content: EditorialRow;
  account: EditorialRow;
  mediaAssets: EditorialRow[];
  systemSettings: EditorialRow | null = {
    singleton_key: "global",
    emergency_stop: false,
    production_publishing_enabled: true,
  };
  rpcInputs: CreatePostRpcInput[] = [];
  publishLogs: PublishLogInsert[] = [];
  completions: CompleteJobInput[] = [];
  jobReads = 0;
  systemSettingsReads = 0;
  throwOnCreate = false;
  throwOnSystemSettings = false;
  throwOnPublishLog = false;
  budgetHardStop = false;
  explicitApproval = true;
  approval: EditorialRow = {
    id: "approval-1",
    content_id: "content-1",
    account_id: "account-1",
    action: "approved",
    to_status: "approved",
    created_at: "2026-12-01T11:00:00.000Z",
  };
  post: EditorialRow = { id: 9191 };

  constructor(overrides: {
    job?: EditorialRow;
    content?: EditorialRow;
    account?: EditorialRow;
    mediaAssets?: EditorialRow[];
  } = {}) {
    this.job = {
      id: "00000000-0000-4000-8000-000000000001",
      status: "claimed",
      job_type: "publish",
      idempotency_key: KEY,
      account_id: "account-1",
      content_id: "content-1",
      expires_at: "2026-12-01T12:05:00.000Z",
      lease_expires_at: "2026-12-01T12:05:00.000Z",
      attempts: 1,
      max_attempts: 3,
      ...overrides.job,
    };
    this.content = {
      id: "content-1",
      account_id: "account-1",
      kind: "media_feature",
      status: "approved",
      approval_required: true,
      classification: "sfw",
      is_nsfw: false,
      licence: "CC0-1.0",
      reuse_allowed: true,
      post_kind: "media",
      body: "A precise editorial caption",
      visibility: "public",
      text_theme: "cobalt",
      location: "New York",
      slides: [],
      ...overrides.content,
    };
    this.account = {
      id: "account-1",
      user_id: 777,
      status: "active",
      automation_state: "active",
      approval_mode: "mixed",
      production_publish_enabled: true,
      config: {},
      metadata: {},
      ...overrides.account,
    };
    this.mediaAssets = overrides.mediaAssets || [
      {
        kind: "image",
        status: "approved",
        url: "https://cdn.test/editorial.jpg",
        thumbnail_url: "https://cdn.test/editorial-thumb.jpg",
        mime_type: "image/jpeg",
        licence: "CC0-1.0",
        reuse_allowed: true,
      },
    ];
  }

  readSystemSettings(): Promise<EditorialRow | null> {
    this.systemSettingsReads += 1;
    if (this.throwOnSystemSettings) return Promise.reject(new Error("synthetic settings failure"));
    return Promise.resolve(this.systemSettings);
  }

  readJob(_jobId: string): Promise<EditorialRow | null> {
    this.jobReads += 1;
    return Promise.resolve(this.job);
  }

  readContent(_contentId: string | number): Promise<EditorialRow | null> {
    return Promise.resolve(this.content);
  }

  readAccount(_accountId: string | number): Promise<EditorialRow | null> {
    return Promise.resolve(this.account);
  }

  readMediaAssets(_contentId: string | number): Promise<EditorialRow[]> {
    return Promise.resolve(this.mediaAssets);
  }

  readBudgetHardStop(_accountId: string | number): Promise<boolean> {
    return Promise.resolve(this.budgetHardStop);
  }

  readLatestApproval(_contentId: string | number, _accountId: string | number): Promise<EditorialRow | null> {
    return Promise.resolve(this.explicitApproval ? this.approval : null);
  }

  readPublishLog(_jobId: unknown, operationKey: string): Promise<EditorialRow | null> {
    const row = [...this.publishLogs].reverse().find((log) =>
      log.operation_key === operationKey && log.post_id !== null
    );
    return Promise.resolve(row ? { post_id: row.post_id } : null);
  }

  createPostIdempotent(input: CreatePostRpcInput): Promise<EditorialRow | null> {
    if (this.throwOnCreate) return Promise.reject(new Error("synthetic rpc failure"));
    this.rpcInputs.push(input);
    return Promise.resolve(this.post);
  }

  insertPublishLog(row: PublishLogInsert): Promise<void> {
    if (this.throwOnPublishLog) return Promise.reject(new Error("duplicate operation key"));
    this.publishLogs.push(row);
    return Promise.resolve();
  }

  markContentReview(_contentId: string | number): Promise<void> {
    this.content.status = "review";
    return Promise.resolve();
  }

  completeJob(input: CompleteJobInput): Promise<void> {
    this.completions.push(input);
    return Promise.resolve();
  }
}

async function invoke(
  store: FakeEditorialStore,
  secret = SECRET,
  key = KEY,
  options: { serviceSecret?: string; authHeader?: "cron" | "service" } = {},
): Promise<{
  status: number;
  body: Record<string, unknown>;
}> {
  const authHeader = options.authHeader || (options.serviceSecret ? "service" : "cron");
  const secretHeader = authHeader === "service" ? "x-editorial-service-secret" : "x-cron-secret";
  const response = await handlePublisherRequest(
    new Request("https://functions.test/editorial-publisher", {
      method: "POST",
      headers: { "Content-Type": "application/json", [secretHeader]: secret },
      body: JSON.stringify({ jobId: "00000000-0000-4000-8000-000000000001", idempotencyKey: key }),
    }),
    { cronSecret: SECRET, serviceSecret: options.serviceSecret, store, now: NOW },
  );
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

function errorCode(body: Record<string, unknown>): string {
  const error = body.error as Record<string, unknown> | undefined;
  return String(error?.code || "");
}

Deno.test("unauthorized requests are refused before any store read", async () => {
  const store = new FakeEditorialStore();
  const result = await invoke(store, "wrong-secret");
  assertEquals(result.status, 403);
  assertEquals(errorCode(result.body), "unauthorized");
  assertEquals(store.jobReads, 0);
  assertEquals(store.systemSettingsReads, 0);
  assertEquals(store.rpcInputs.length, 0);
});

Deno.test("a configured service secret is required and the cron secret is not an alternative", async () => {
  const serviceSecret = "test-service-secret";
  const cronAttempt = await invoke(new FakeEditorialStore(), SECRET, KEY, {
    serviceSecret,
    authHeader: "cron",
  });
  assertEquals(cronAttempt.status, 403);
  assertEquals(errorCode(cronAttempt.body), "unauthorized");

  const serviceStore = new FakeEditorialStore();
  const serviceAttempt = await invoke(serviceStore, serviceSecret, KEY, {
    serviceSecret,
    authHeader: "service",
  });
  assertEquals(serviceAttempt.status, 200);
  assertEquals(serviceStore.rpcInputs.length, 1);
});

Deno.test("global production publishing disabled fails closed and clears an active lease", async () => {
  const store = new FakeEditorialStore();
  store.systemSettings = {
    singleton_key: "global",
    emergency_stop: false,
    production_publishing_enabled: false,
  };
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "production_publish_disabled");
  assertEquals(store.jobReads, 1);
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.publishLogs.at(-1)?.status, "suppressed");
  assertEquals(store.publishLogs.at(-1)?.error, "production_publish_disabled");
  assertEquals(store.completions.at(-1)?.status, "cancelled");
  assertEquals(store.completions.at(-1)?.error, "production_publish_disabled");
});

Deno.test("a missing global settings row fails closed and clears an active lease", async () => {
  const store = new FakeEditorialStore();
  store.systemSettings = null;
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "production_publish_disabled");
  assertEquals(store.jobReads, 1);
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.publishLogs.at(-1)?.status, "suppressed");
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("unreadable global settings fail closed without publication", async () => {
  const store = new FakeEditorialStore();
  store.throwOnSystemSettings = true;
  const result = await invoke(store);
  assertEquals(result.status, 503);
  assertEquals(errorCode(result.body), "system_settings_unavailable");
  assertEquals(store.jobReads, 0);
  assertEquals(store.rpcInputs.length, 0);
});

Deno.test("the global settings emergency stop fails closed and clears an active lease", async () => {
  const store = new FakeEditorialStore();
  store.systemSettings = {
    singleton_key: "global",
    emergency_stop: true,
    production_publishing_enabled: true,
  };
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "emergency_stop");
  assertEquals(store.jobReads, 1);
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.publishLogs.at(-1)?.status, "suppressed");
  assertEquals(store.publishLogs.at(-1)?.error, "emergency_stop");
  assertEquals(store.completions.at(-1)?.status, "cancelled");
  assertEquals(store.completions.at(-1)?.error, "emergency_stop");
});

Deno.test("control-stop lease clearing survives a duplicate publish-log write", async () => {
  const store = new FakeEditorialStore();
  store.systemSettings = {
    singleton_key: "global",
    emergency_stop: true,
    production_publishing_enabled: true,
  };
  store.throwOnPublishLog = true;
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "emergency_stop");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.length, 1);
  assertEquals(store.completions[0].status, "cancelled");
  assertEquals(store.completions[0].error, "emergency_stop");
});

Deno.test("an expired job is refused before publication", async () => {
  const store = new FakeEditorialStore({
    job: { expires_at: "2026-12-01T11:59:59.000Z" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 409);
  assertEquals(errorCode(result.body), "job_expired");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.length, 0);
});

Deno.test("a paused account is refused and its lease is released without consuming an attempt", async () => {
  const store = new FakeEditorialStore({
    account: { status: "paused", automation_state: "paused" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 409);
  assertEquals(errorCode(result.body), "account_paused");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.publishLogs.at(-1)?.status, "suppressed");
  assertEquals(store.completions.at(-1)?.status, "pending");
  assertEquals(store.completions.at(-1)?.attempts, 0);
  assertEquals(store.completions.at(-1)?.nextRunAt, "2026-12-01T12:10:00.000Z");
});

Deno.test("production publishing stays disabled unless explicitly enabled and clears the lease", async () => {
  const store = new FakeEditorialStore({
    account: { production_publish_enabled: false },
  });
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "production_publish_disabled");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
  assertEquals(store.completions.at(-1)?.error, "production_publish_disabled");
});

Deno.test("missing licence or reuse permission is cancelled for manual review", async () => {
  const store = new FakeEditorialStore({
    mediaAssets: [{ kind: "image", url: "https://cdn.test/editorial.jpg", licence: null, reuse_allowed: false }],
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "licence_missing");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.content.status, "review");
  assertEquals(store.publishLogs.at(-1)?.status, "suppressed");
  assertEquals(store.publishLogs.at(-1)?.operation_key, KEY);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("successful publication uses the create_post_idempotent payload shape", async () => {
  const store = new FakeEditorialStore();
  const result = await invoke(store);
  assertEquals(result.status, 200);
  assertEquals(store.rpcInputs.length, 1);
  const input = store.rpcInputs[0];
  assertEquals(input.authorId, 777);
  assertEquals(input.operationId, KEY);
  assertEquals(input.payload, {
    content: "A precise editorial caption",
    post_kind: "media",
    text_theme: "cobalt",
    location: "New York",
    is_nsfw: false,
    visibility: "public",
    slides: [],
    media: [
      {
        type: "image",
        url: "https://cdn.test/editorial.jpg",
        thumbnail: "https://cdn.test/editorial-thumb.jpg",
        mimeType: "image/jpeg",
      },
    ],
  });
  assertEquals(store.publishLogs.at(-1)?.post_id, 9191);
  assertEquals(store.completions.at(-1)?.status, "succeeded");
  assertEquals(store.completions.at(-1)?.postId, 9191);
});

Deno.test("replaying a succeeded operation key does not create a second post", async () => {
  const store = new FakeEditorialStore();
  const first = await invoke(store);
  assertEquals(first.status, 200);
  assertEquals(store.rpcInputs.length, 1);

  store.job = { ...store.job, status: "succeeded", published_post_id: 9191 };
  const second = await invoke(store);
  assertEquals(second.status, 200);
  const data = second.body.data as Record<string, unknown>;
  assertEquals(data.replayed, true);
  assertEquals(data.postId, 9191);
  assertEquals(store.rpcInputs.length, 1);
});

Deno.test("After Dark explicit approval maps to a true NSFW flag", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
    content: {
      classification: "after_dark",
      is_nsfw: true,
      visibility: "followers",
      status: "approved",
    },
  });
  const result = await invoke(store);
  assertEquals(result.status, 200);
  assertEquals(store.rpcInputs[0].payload.is_nsfw, true);
  assertEquals(store.rpcInputs[0].payload.visibility, "followers");
});

Deno.test("After Dark without the manual approval lane is cancelled", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "auto_after_validation" },
    content: {
      classification: "after_dark",
      is_nsfw: true,
      visibility: "followers",
      status: "approved",
    },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "after_dark_approval_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("After Dark without an explicit approval record is cancelled", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
    content: {
      classification: "after_dark",
      is_nsfw: true,
      visibility: "followers",
      status: "approved",
    },
  });
  store.explicitApproval = false;
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "after_dark_explicit_approval_missing");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("a conflicting NSFW flag is cancelled for manual review", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
    content: { classification: "after_dark", is_nsfw: false, visibility: "followers" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "nsfw_flag_conflict");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("uncertain classification is cancelled instead of publishing", async () => {
  const store = new FakeEditorialStore({
    content: { classification: "mature_maybe" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "classification_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.content.status, "review");
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("a non-publish job type is rejected as a system defect", async () => {
  const store = new FakeEditorialStore({
    job: { job_type: "render" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "unsupported_job_type");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.publishLogs.at(-1)?.status, "failed");
  assertEquals(store.completions.at(-1)?.status, "dead");
});

Deno.test("content owned by a different account is rejected as a system defect", async () => {
  const store = new FakeEditorialStore({
    content: { account_id: "account-2" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "content_account_mismatch");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "dead");
});

Deno.test("approval-required SFW content is cancelled without a fresh matching approval", async () => {
  const store = new FakeEditorialStore();
  store.explicitApproval = false;
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "explicit_approval_missing");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.content.status, "review");
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("approval-required content rejects an approval for another account", async () => {
  const store = new FakeEditorialStore();
  store.approval = { ...store.approval, account_id: "account-2" };
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "explicit_approval_missing");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("approval-required content rejects a superseded or future approval decision", async () => {
  const rejected = new FakeEditorialStore();
  rejected.approval = { ...rejected.approval, action: "rejected", to_status: "rejected" };
  const rejectedResult = await invoke(rejected);
  assertEquals(rejectedResult.status, 422);
  assertEquals(errorCode(rejectedResult.body), "explicit_approval_missing");
  assertEquals(rejected.rpcInputs.length, 0);

  const future = new FakeEditorialStore();
  future.approval = { ...future.approval, created_at: "2026-12-01T12:00:01.000Z" };
  const futureResult = await invoke(future);
  assertEquals(futureResult.status, 422);
  assertEquals(errorCode(futureResult.body), "explicit_approval_missing");
  assertEquals(future.rpcInputs.length, 0);
});

Deno.test("approval_required false allows SFW publication without an approval row", async () => {
  const store = new FakeEditorialStore({
    content: { approval_required: false },
  });
  store.explicitApproval = false;
  const result = await invoke(store);
  assertEquals(result.status, 200);
  assertEquals(store.rpcInputs.length, 1);
});

Deno.test("an After Dark account cannot publish SFW-classified content", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "adult_classification_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("adult editorial content cannot publish with SFW classification", async () => {
  const store = new FakeEditorialStore({
    content: { kind: "adult_editorial" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "adult_classification_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("After Dark content cannot publish with public visibility", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
    content: {
      classification: "after_dark",
      is_nsfw: true,
      visibility: "public",
      status: "approved",
    },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "adult_visibility_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});

Deno.test("publish failure records retry backoff before the attempt cap", async () => {
  const store = new FakeEditorialStore();
  store.throwOnCreate = true;
  const result = await invoke(store);
  assertEquals(result.status, 500);
  assertEquals(errorCode(result.body), "publish_failed");
  const completion = store.completions.at(-1);
  assertEquals(completion?.status, "failed");
  assertEquals(completion?.attempts, 1);
  assert(completion?.nextRunAt, "retry time should be present");
  assertEquals((completion?.backoff as Record<string, unknown>).delaySeconds, 60);
});

Deno.test("publish failure at the attempt cap marks the job dead", async () => {
  const store = new FakeEditorialStore({
    job: { attempts: 3, max_attempts: 3 },
  });
  store.throwOnCreate = true;
  const result = await invoke(store);
  assertEquals(result.status, 500);
  assertEquals(errorCode(result.body), "publish_dead");
  const completion = store.completions.at(-1);
  assertEquals(completion?.status, "dead");
  assertEquals(completion?.attempts, 3);
  assertEquals(completion?.nextRunAt, null);
  assertEquals(completion?.backoff, null);
  assertEquals(store.publishLogs.at(-1)?.status, "failed");
});

Deno.test("budget hard stop is refused before publication and clears the lease", async () => {
  const store = new FakeEditorialStore();
  store.budgetHardStop = true;
  const result = await invoke(store);
  assertEquals(result.status, 423);
  assertEquals(errorCode(result.body), "budget_hard_stop");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
  assertEquals(store.completions.at(-1)?.error, "budget_hard_stop");
});

Deno.test("global emergency stop is refused before publication", async () => {
  const store = new FakeEditorialStore();
  const response = await handlePublisherRequest(
    new Request("https://functions.test/editorial-publisher", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-cron-secret": SECRET },
      body: JSON.stringify({ jobId: "00000000-0000-4000-8000-000000000001", idempotencyKey: KEY }),
    }),
    { cronSecret: SECRET, store, now: NOW, emergencyStop: true },
  );
  assertEquals(response.status, 423);
  const body = await response.json() as Record<string, unknown>;
  assertEquals(errorCode(body), "emergency_stop");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
  assertEquals(store.completions.at(-1)?.error, "emergency_stop");
});

Deno.test("After Dark content with missing visibility is cancelled", async () => {
  const store = new FakeEditorialStore({
    account: { slug: "after-dark", approval_mode: "manual_always" },
    content: { classification: "after_dark", is_nsfw: true, visibility: null, status: "approved" },
  });
  const result = await invoke(store);
  assertEquals(result.status, 422);
  assertEquals(errorCode(result.body), "adult_visibility_uncertain");
  assertEquals(store.rpcInputs.length, 0);
  assertEquals(store.completions.at(-1)?.status, "cancelled");
});
