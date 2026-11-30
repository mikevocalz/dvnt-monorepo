import test from "node:test";
import assert from "node:assert/strict";
import { exactContentHash, isExactDuplicate, semanticDuplicateScore, isSemanticDuplicate, toPgVectorLiteral, InMemoryEmbeddingVectorStore, detectCrossAccountCollision } from "./dedupe.ts";
import { evaluateMonthlyBudget, deterministicContinuationPlan } from "./budget.ts";
import { createEmptyAccountMemory, recordHeadline, hasMemoryValue, InMemoryAccountMemoryStore, writeMemoryEntry } from "./memory.ts";

test("exact dedupe hash is stable across case and punctuation normalization", () => {
  assert.equal(isExactDuplicate("The Council passes Bill 42!", "the council passes bill 42"), true);
  assert.equal(exactContentHash("hello"), exactContentHash("hello"));
  assert.equal(isExactDuplicate("hello world", "goodbye world"), false);
});

test("semantic duplicate scoring and pgvector literal shape", async () => {
  assert.equal(semanticDuplicateScore([1, 0], [1, 0]), 1);
  assert.equal(isSemanticDuplicate(semanticDuplicateScore([1, 0], [1, 0]), 0.9), true);
  assert.equal(isSemanticDuplicate(semanticDuplicateScore([1, 0], [0, 1]), 0.9), false);
  assert.equal(toPgVectorLiteral([1, 0.5]), "[1,0.5]");

  const store = new InMemoryEmbeddingVectorStore();
  await store.upsert({ accountId: "a", contentKey: "one", exactHash: exactContentHash("same story"), embedding: [1, 0] });
  const collisions = await detectCrossAccountCollision({
    candidate: { accountId: "b", contentKey: "two", exactHash: exactContentHash("same story"), embedding: [1, 0] },
    store,
  });
  assert.equal(collisions.length, 1);
  assert.equal(collisions[0]?.exact, true);
});

test("budget thresholds hit 50, 80 and hard stop deterministically", () => {
  const base = { accountId: "acct", month: "2026-11", accountBudgetUsd: 10, networkCeilingUsd: 50 };
  assert.equal(evaluateMonthlyBudget({ ...base, accountSpentUsd: 4.99, networkSpentUsd: 0 }).state, "ok");
  assert.equal(evaluateMonthlyBudget({ ...base, accountSpentUsd: 5, networkSpentUsd: 0 }).state, "warn_50");
  assert.equal(evaluateMonthlyBudget({ ...base, accountSpentUsd: 8, networkSpentUsd: 0 }).state, "warn_80");
  const stopped = evaluateMonthlyBudget({ ...base, accountSpentUsd: 10, networkSpentUsd: 0 });
  assert.equal(stopped.state, "hard_stop");
  assert.equal(stopped.paidGenerationAllowed, false);
  assert.equal(stopped.deterministicFreePostsAllowed, true);
});

test("network ceiling defaults to 50 and free deterministic continuation survives suspension", () => {
  const evaluation = evaluateMonthlyBudget({ accountId: "acct", month: "2026-11", accountSpentUsd: 0, accountBudgetUsd: 10, networkSpentUsd: 50 });
  assert.equal(evaluation.state, "hard_stop");
  const plan = deterministicContinuationPlan(evaluation);
  assert.equal(plan.paidGeneration, false);
  assert.equal(plan.deterministicFreePosts, true);
});

test("account memory isolation prevents cross-account writes", async () => {
  const memory = recordHeadline(createEmptyAccountMemory("a"), "One headline", "2026-11-29T12:00:00Z");
  assert.equal(hasMemoryValue(memory, "headline", "one headline"), true);
  assert.throws(() => writeMemoryEntry(memory, { accountId: "b", kind: "headline", key: "x", value: "x", occurredAt: "2026-11-29T12:00:00Z" }));

  const store = new InMemoryAccountMemoryStore();
  await store.write({ accountId: "a", kind: "headline", key: "A headline", value: "A headline", occurredAt: "2026-11-29T12:00:00Z" });
  const other = await store.read("b");
  assert.equal(hasMemoryValue(other, "headline", "A headline"), false);
});
