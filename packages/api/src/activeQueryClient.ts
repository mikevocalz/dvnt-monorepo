import type { QueryClient } from '@tanstack/react-query';

/**
 * The QueryClient the provider is actually serving, readable from outside React.
 *
 * Sign-out has to empty the cache the screens read from. The web client is
 * created inside ApiProvider, so nothing outside the tree could reach it: the
 * sign-out path cleared a handle nobody had set, the previous account's
 * queries stayed in memory, and the persister wrote them straight back to
 * localStorage on the next cache event.
 *
 * The slot is a well-known global symbol, not a module variable, for two
 * reasons: this package must not import the app package (which owns sign-out),
 * and a bundler may evaluate this module more than once, which would give the
 * provider and the reader different module-level variables.
 *
 * Browser only. A server render must never publish a client into a slot that
 * outlives the request.
 */
export const ACTIVE_QUERY_CLIENT_SLOT = Symbol.for('dvnt.activeQueryClient');

export function registerActiveQueryClient(client: QueryClient): void {
  if (typeof window === 'undefined') return;
  Reflect.set(globalThis, ACTIVE_QUERY_CLIENT_SLOT, client);
}

export function getActiveQueryClient(): QueryClient | null {
  const value: unknown = Reflect.get(globalThis, ACTIVE_QUERY_CLIENT_SLOT);
  return isQueryClient(value) ? value : null;
}

function isQueryClient(value: unknown): value is QueryClient {
  return typeof value === 'object' && value !== null
    && typeof Reflect.get(value, 'clear') === 'function'
    && typeof Reflect.get(value, 'cancelQueries') === 'function';
}
