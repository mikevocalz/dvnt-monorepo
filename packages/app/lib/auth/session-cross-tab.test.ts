import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountTokenCache } from './account-token-cache.ts';
import { installSessionCrossTab, SESSION_BOUNDARY_KEY } from './session-cross-tab.ts';

function harness() {
  const target = new EventTarget();
  const document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const writes: Array<[string, string]> = [];
  const listeners = new Set<() => void>();
  let clock = 100;
  let invalidations = 0;
  let revalidations = 0;
  let unsubscriptions = 0;
  const publish = () => { for (const listener of listeners) listener(); };
  const window = Object.assign(target, {
    document,
    localStorage: { setItem: (key: string, value: string) => { writes.push([key, value]); } },
  });
  const cleanup = installSessionCrossTab({
    target: window as unknown as Window,
    now: () => clock,
    subscribe(listener) { listeners.add(listener); return () => { unsubscriptions++; listeners.delete(listener); }; },
    invalidate() { invalidations++; publish(); },
    revalidate() { revalidations++; },
  });
  const storage = (key: string | null) => target.dispatchEvent(Object.assign(new Event('storage'), { key }));
  return { target, document, writes, listeners, publish, storage, cleanup,
    advance: (ms: number) => { clock += ms; },
    counts: () => ({ invalidations, revalidations, unsubscriptions }),
  };
}

test('local boundaries publish unique opaque signals; received signals invalidate without echo', () => {
  const h = harness();
  h.publish(); h.publish();
  assert.equal(h.writes.length, 2);
  assert.ok(h.writes.every(([key]) => key === SESSION_BOUNDARY_KEY));
  assert.notEqual(h.writes[0][1], h.writes[1][1]);
  h.storage(SESSION_BOUNDARY_KEY);
  assert.equal(h.counts().invalidations, 1);
  assert.equal(h.writes.length, 2, 'receiving a boundary must not echo its publication');
  h.storage(null);
  assert.equal(h.counts().invalidations, 2, 'clear() is also an invalidation');
  assert.equal(h.writes.length, 2);
  h.storage('unrelated-setting');
  assert.equal(h.counts().invalidations, 2);
  h.publish();
  assert.equal(h.writes.length, 3, 'local publication resumes after receiving');
  h.cleanup();
});

test('focus and visibility restore produce one immediate revalidation in either order', () => {
  for (const order of [['focus', 'visible'], ['visible', 'focus']]) {
    const h = harness();
    for (const event of order) {
      if (event === 'focus') h.target.dispatchEvent(new Event('focus'));
      else h.document.dispatchEvent(new Event('visibilitychange'));
      assert.equal(h.counts().revalidations, 1);
    }
    assert.deepEqual(h.writes, []);
    h.cleanup();
  }
});

test('genuine re-entry, storage invalidation, and a later standalone event still validate', () => {
  const h = harness();
  h.target.dispatchEvent(new Event('focus'));
  h.target.dispatchEvent(new Event('blur'));
  h.target.dispatchEvent(new Event('focus'));
  assert.equal(h.counts().revalidations, 2);
  h.document.visibilityState = 'hidden';
  h.document.dispatchEvent(new Event('visibilitychange'));
  h.target.dispatchEvent(new Event('focus'));
  assert.equal(h.counts().revalidations, 2);
  h.document.visibilityState = 'visible';
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.counts().revalidations, 3);
  h.storage(SESSION_BOUNDARY_KEY);
  h.target.dispatchEvent(new Event('focus'));
  assert.equal(h.counts().revalidations, 4);
  h.advance(500);
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.counts().revalidations, 5);
  h.cleanup();
});

test('browser event pairs do not fetch get-session again after the first request settles', async () => {
  const h = harness();
  let requests = 0;
  const cache = createAccountTokenCache({
    getIdentity: () => ({ id: 'fixture-account' }),
    getSession: async () => {
      requests++;
      return { data: { user: { id: 'fixture-account' }, session: { token: 'fixture-session' } } };
    },
  });
  const reads: Promise<string | null>[] = [];
  h.cleanup();
  const cleanup = installSessionCrossTab({
    target: Object.assign(h.target, { document: h.document }) as unknown as Window,
    subscribe: () => () => {},
    invalidate: cache.invalidate,
    now: () => 100,
    revalidate: () => { reads.push(cache.getToken(true)); },
  });
  try {
    h.target.dispatchEvent(new Event('focus'));
    assert.equal(await reads[0], 'fixture-session');
    h.document.dispatchEvent(new Event('visibilitychange'));
    await Promise.all(reads);
    assert.equal(requests, 1);
    h.target.dispatchEvent(new Event('blur'));
    h.target.dispatchEvent(new Event('focus'));
    await Promise.all(reads);
    assert.equal(requests, 2);
  } finally {
    cleanup();
  }
});

test('cleanup removes all window/document listeners and unsubscribes lifecycle observer', () => {
  const h = harness();
  assert.equal(h.listeners.size, 1);
  h.cleanup();
  assert.equal(h.listeners.size, 0);
  h.publish();
  h.storage(SESSION_BOUNDARY_KEY);
  h.storage(null);
  h.target.dispatchEvent(new Event('focus'));
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(h.counts(), { invalidations: 0, revalidations: 0, unsubscriptions: 1 });
  assert.deepEqual(h.writes, []);
});
