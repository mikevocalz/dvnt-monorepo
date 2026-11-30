/**
 * Discovery exclusion for editorial identities. This is a pure helper because
 * the newest-member RPC and search composition live outside the feed-owned
 * files. Callers can apply it to rows after the projection adds account_kind.
 */

import { isEditorialAccount } from "../posts/editorial-post.ts";

function objectOrNull(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** True when a discovery row, or its nested member identity, is editorial. */
export function isEditorialDiscoveryCandidate(candidate: unknown): boolean {
  if (isEditorialAccount(candidate)) return true;
  const row = objectOrNull(candidate);
  if (!row) return false;
  return [row.user, row.member, row.account, row.profile].some((nested) =>
    isEditorialAccount(nested),
  );
}

/** Remove editorial accounts without changing the order of member candidates. */
export function excludeEditorialAccounts<T>(candidates: readonly T[]): T[] {
  return candidates.filter((candidate) => !isEditorialDiscoveryCandidate(candidate));
}
