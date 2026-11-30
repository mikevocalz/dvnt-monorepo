import { createHash } from "node:crypto";
import type { CacheMetadata, FreshnessPolicy } from "./types.ts";

export function sha256Hex(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
}

export function queryHash(query: unknown): string {
  return sha256Hex(stableStringify(query ?? null));
}

export interface CacheKeyInput {
  sourceId: string;
  operation: string;
  query: unknown;
  editorialDate?: string;
}

export function createCacheKey(input: CacheKeyInput): { cacheKey: string; backendKey: string; queryHash: string } {
  const hash = queryHash({ operation: input.operation, query: input.query, editorialDate: input.editorialDate ?? null });
  const datePart = input.editorialDate ? `:${input.editorialDate}` : "";
  return {
    cacheKey: `${input.sourceId}:${input.operation}${datePart}:${hash.slice(0, 24)}`,
    backendKey: `editorial-source-cache/${input.sourceId}/${input.operation}${datePart}/${hash}`,
    queryHash: hash,
  };
}

export function createCacheMetadata(input: {
  sourceId: string;
  operation: string;
  query: unknown;
  rawBody: string;
  ttlMs: number;
  fetchedAt?: Date;
  editorialDate?: string;
}): CacheMetadata {
  const fetchedAt = input.fetchedAt ?? new Date();
  const key = createCacheKey({
    sourceId: input.sourceId,
    operation: input.operation,
    query: input.query,
    editorialDate: input.editorialDate,
  });
  return {
    cacheKey: key.cacheKey,
    backendKey: key.backendKey,
    queryHash: key.queryHash,
    sourceId: input.sourceId,
    fetchedAt: fetchedAt.toISOString(),
    expiresAt: new Date(fetchedAt.getTime() + input.ttlMs).toISOString(),
    ttlMs: input.ttlMs,
    stale: false,
    rawHash: sha256Hex(input.rawBody),
  };
}

export function attachCacheHash<T extends { rawHash: string; cache?: CacheMetadata }>(item: T, cache: CacheMetadata): T {
  return { ...item, rawHash: cache.rawHash, cache };
}

export interface FreshnessDecision {
  fresh: boolean;
  stale: boolean;
  expired: boolean;
  refreshDue: boolean;
  ageMs: number;
  reason: string;
}

export function evaluateFreshness(metadata: CacheMetadata, policy: FreshnessPolicy, now = new Date()): FreshnessDecision {
  const fetchedAtMs = Date.parse(metadata.fetchedAt);
  const expiresAtMs = Date.parse(metadata.expiresAt);
  if (!Number.isFinite(fetchedAtMs) || !Number.isFinite(expiresAtMs)) {
    return { fresh: false, stale: true, expired: true, refreshDue: true, ageMs: 0, reason: "invalid-cache-date" };
  }
  const ageMs = Math.max(0, now.getTime() - fetchedAtMs);
  const effectiveTtlMs = Math.min(metadata.ttlMs, policy.ttlMs);
  const expired = ageMs >= effectiveTtlMs || now.getTime() >= expiresAtMs;
  const staleAfterMs = policy.staleAfterMs ?? effectiveTtlMs;
  const stale = ageMs >= staleAfterMs || expired;
  const refreshDue = ageMs + policy.refreshBeforeExpiryMs >= effectiveTtlMs;
  return {
    fresh: !expired,
    stale,
    expired,
    refreshDue,
    ageMs,
    reason: expired ? "expired" : refreshDue ? "refresh-window" : "fresh",
  };
}

export function editorialDateKey(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export function markStale(metadata: CacheMetadata): CacheMetadata {
  return { ...metadata, stale: true };
}
