import test from "node:test";
import assert from "node:assert/strict";
import { getEditorialAccount } from "./accounts.ts";
import { createEmptyAccountMemory } from "./memory.ts";
import type { EditorialContentRecord, GeneratedPost, SourceReference } from "./schemas.ts";
import { runPrepublishPipeline, type EditorialDatabase, type EditorialJob } from "./pipeline.ts";

function source(id: string): SourceReference {
  return {
    id,
    provider: "Fixture Provider",
    title: "Moon fixture",
    url: `https://example.com/${id}`,
    fetchedAt: "2026-11-29T11:00:00.000Z",
    license: "CC0",
    attribution: "Fixture Provider",
    termsUrl: "https://example.com/terms",
    termsCheckedAt: "2026-11-29",
    reuseAllowed: true,
    independent: true,
  };
}

function generatedPost(): GeneratedPost {
  return {
    headline: "The moon is flirting with your calendar",
    caption: "The sky is flirting, but the details stay grounded.",
    summary: "A concise original moon note.",
    altText: "Purple celestial editorial card.",
    category: "moon phases",
    disclosures: ["AI-assisted editorial", "Astrology for entertainment"],
    hashtags: [],
    claims: [{ text: "The source describes tonight's moon phase.", sourceIds: ["s1"], material: true }],
    sourceIds: ["s1"],
  };
}

class TestDatabase implements EditorialDatabase {
  readonly contents = new Map<string, EditorialContentRecord>();
  readonly jobs = new Map<string, EditorialJob>();

  async saveContent(record: EditorialContentRecord): Promise<void> {
    this.contents.set(record.id, record);
  }

  async getContent(contentId: string): Promise<EditorialContentRecord | undefined> {
    return this.contents.get(contentId);
  }

  async insertJob(job: EditorialJob): Promise<void> {
    this.jobs.set(job.id, job);
  }

  async claimDueJobs(): Promise<readonly EditorialJob[]> {
    return [];
  }

  async updateJob(job: EditorialJob): Promise<void> {
    this.jobs.set(job.id, job);
  }
}

test("prepublish pipeline composes real stages with injected external effects", async () => {
  const account = getEditorialAccount("@dvntcosmic");
  const database = new TestDatabase();
  const results = await runPrepublishPipeline(
    {
      account,
      editorialDate: "2026-11-29",
      memory: createEmptyAccountMemory(account.id),
      now: new Date("2026-11-29T11:00:00.000Z"),
    },
    {
      database,
      sourceRegistry: {
        fetchForSlot: async () => [{ source: source("s1"), text: "The moon phase data for the evening.", publishedAt: "2026-11-29T10:00:00.000Z" }],
      },
      writer: {
        write: async () => ({
          post: generatedPost(),
          usage: [{
            provider: "fixture",
            model: "fixture-model",
            inputTokens: 10,
            outputTokens: 20,
            totalTokens: 30,
            estimatedCostUsd: null,
            costStatus: "unpriced",
            recordedAt: "2026-11-29T11:00:00.000Z",
          }],
        }),
      },
      renderer: {
        render: async () => ({
          assetIds: ["asset-1"],
          media: [{ assetId: "asset-1", width: 1200, height: 1200, format: "webp", altText: "Purple celestial editorial card.", licence: "CC0", attribution: "Fixture Provider", reuseAllowed: true }],
        }),
      },
    },
  );

  assert.equal(results.length, 12);
  const first = results[0];
  assert.equal(first?.moderation?.decision, "pass");
  assert.equal(first?.record?.status, "scheduled");
  assert.equal(first?.job?.state, "pending");
  assert.equal(database.contents.size, 12);
  assert.equal(database.jobs.size, 12);
});
