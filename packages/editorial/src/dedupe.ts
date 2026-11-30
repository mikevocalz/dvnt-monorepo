import { createHash } from "node:crypto";

export interface EmbeddingInput {
  text: string;
  accountId: string;
  contentKey: string;
}

export interface EmbeddingOutput {
  embedding: readonly number[];
  model: string;
  dimensions: number;
  usageTokens?: number;
}

export interface EmbeddingProvider {
  embed(input: EmbeddingInput): Promise<EmbeddingOutput>;
}

export interface StoredEmbeddingRecord {
  accountId: string;
  contentKey: string;
  exactHash: string;
  embedding: readonly number[];
  editorialDate?: string;
}

export interface EmbeddingVectorStore {
  upsert(record: StoredEmbeddingRecord): Promise<void>;
  nearestByEmbedding(embedding: readonly number[], options: { limit: number; excludeContentKey?: string }): Promise<readonly (StoredEmbeddingRecord & { distance: number })[]>;
  findByExactHash(hash: string): Promise<readonly StoredEmbeddingRecord[]>;
}

export function normalizeForDedupe(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/\s+/g, " ");
}

export function exactContentHash(text: string): string {
  return createHash("sha256").update(normalizeForDedupe(text), "utf8").digest("hex");
}

export function isExactDuplicate(left: string, right: string): boolean {
  return exactContentHash(left) === exactContentHash(right);
}

export function assertEmbeddingShape(embedding: readonly number[]): void {
  if (embedding.length === 0) throw new Error("Embedding must not be empty");
  if (!embedding.every((value) => Number.isFinite(value))) throw new Error("Embedding contains a non-finite value");
}

export function dotProduct(left: readonly number[], right: readonly number[]): number {
  if (left.length !== right.length) throw new Error(`Embedding dimension mismatch: ${left.length} versus ${right.length}`);
  assertEmbeddingShape(left);
  assertEmbeddingShape(right);
  return left.reduce((sum, value, index) => sum + value * right[index]!, 0);
}

export function cosineSimilarity(left: readonly number[], right: readonly number[]): number {
  const leftNorm = Math.sqrt(dotProduct(left, left));
  const rightNorm = Math.sqrt(dotProduct(right, right));
  if (leftNorm === 0 || rightNorm === 0) return 0;
  return dotProduct(left, right) / (leftNorm * rightNorm);
}

export function semanticDuplicateScore(leftEmbedding: readonly number[], rightEmbedding: readonly number[]): number {
  return Math.max(-1, Math.min(1, cosineSimilarity(leftEmbedding, rightEmbedding)));
}

export function isSemanticDuplicate(score: number, threshold = 0.9): boolean {
  if (threshold < -1 || threshold > 1) throw new Error("Semantic duplicate threshold must be between -1 and 1");
  return score >= threshold;
}

export function toPgVectorLiteral(embedding: readonly number[]): string {
  assertEmbeddingShape(embedding);
  return `[${embedding.map((value) => Number(value.toPrecision(10))).join(",")}]`;
}

export interface CrossAccountCollision {
  leftAccountId: string;
  rightAccountId: string;
  leftContentKey: string;
  rightContentKey: string;
  exact: boolean;
  semanticScore: number;
  threshold: number;
}

export async function detectCrossAccountCollision(input: {
  candidate: StoredEmbeddingRecord;
  store: EmbeddingVectorStore;
  threshold?: number;
  nearestLimit?: number;
}): Promise<CrossAccountCollision[]> {
  const threshold = input.threshold ?? 0.9;
  const exact = await input.store.findByExactHash(input.candidate.exactHash);
  const nearest = await input.store.nearestByEmbedding(input.candidate.embedding, {
    limit: input.nearestLimit ?? 10,
    excludeContentKey: input.candidate.contentKey,
  });
  const collisions = new Map<string, CrossAccountCollision>();

  for (const record of exact) {
    if (record.accountId === input.candidate.accountId || record.contentKey === input.candidate.contentKey) continue;
    collisions.set(`${record.accountId}:${record.contentKey}`, {
      leftAccountId: input.candidate.accountId,
      rightAccountId: record.accountId,
      leftContentKey: input.candidate.contentKey,
      rightContentKey: record.contentKey,
      exact: true,
      semanticScore: 1,
      threshold,
    });
  }

  for (const record of nearest) {
    if (record.accountId === input.candidate.accountId || record.contentKey === input.candidate.contentKey) continue;
    const semanticScore = semanticDuplicateScore(input.candidate.embedding, record.embedding);
    if (!isSemanticDuplicate(semanticScore, threshold)) continue;
    const key = `${record.accountId}:${record.contentKey}`;
    collisions.set(key, {
      leftAccountId: input.candidate.accountId,
      rightAccountId: record.accountId,
      leftContentKey: input.candidate.contentKey,
      rightContentKey: record.contentKey,
      exact: collisions.get(key)?.exact ?? false,
      semanticScore,
      threshold,
    });
  }

  return [...collisions.values()];
}

export class InMemoryEmbeddingVectorStore implements EmbeddingVectorStore {
  private readonly records = new Map<string, StoredEmbeddingRecord>();

  async upsert(record: StoredEmbeddingRecord): Promise<void> {
    assertEmbeddingShape(record.embedding);
    this.records.set(`${record.accountId}:${record.contentKey}`, record);
  }

  async nearestByEmbedding(embedding: readonly number[], options: { limit: number; excludeContentKey?: string }): Promise<readonly (StoredEmbeddingRecord & { distance: number })[]> {
    return [...this.records.values()]
      .filter((record) => record.contentKey !== options.excludeContentKey && record.embedding.length === embedding.length)
      .map((record) => ({ ...record, distance: 1 - semanticDuplicateScore(embedding, record.embedding) }))
      .sort((left, right) => left.distance - right.distance)
      .slice(0, options.limit);
  }

  async findByExactHash(hash: string): Promise<readonly StoredEmbeddingRecord[]> {
    return [...this.records.values()].filter((record) => record.exactHash === hash);
  }
}
